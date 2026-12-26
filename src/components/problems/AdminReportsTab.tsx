'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ExternalLink, Lock, X } from 'lucide-react';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { formatDateTime } from '@/lib/data';
import { pick } from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle } from '@/lib/localize';
import {
  PROBLEM_REPORT_STATUSES,
  REPORT_ADMIN_NOTE_MAX,
  reportCategoryLabel,
  reportStatusLabel,
  type AdminReportItem,
  type ProblemReportStatus,
} from '@/lib/problem-reports';
import type { UiLanguage } from '@/lib/types';
import { EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { Pagination } from '@/components/ui/Pagination';

interface AdminReportsTabProps {
  uiLang: UiLanguage;
  onOpenCountChange?: (count: number) => void;
}

export function AdminReportsTab({ uiLang, onOpenCountChange }: AdminReportsTabProps) {
  const [statusFilter, setStatusFilter] = useState<ProblemReportStatus>('open');
  const [items, setItems] = useState<AdminReportItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [noteByReport, setNoteByReport] = useState<Record<string, string>>({});

  const fetchPage = useCallback(
    async (targetStatus: ProblemReportStatus, targetPage: number, targetSize: number) => {
      setLoading(true);
      setError(null);

      try {
        const res = await fetch(
          `/api/admin/reports?status=${encodeURIComponent(targetStatus)}&page=${Math.max(0, targetPage - 1)}&pageSize=${targetSize}`,
          { method: 'GET' }
        );
        const json = (await res.json().catch(() => ({}))) as {
          items?: AdminReportItem[];
          openCount?: number;
          totalCount?: number;
          error?: string;
        };

        if (!res.ok) {
          throw new Error(json.error || 'Failed to load reports.');
        }

        const fetched = Array.isArray(json.items) ? json.items : [];
        setItems(fetched);
        const exactTotal =
          typeof json.totalCount === 'number'
            ? json.totalCount
            : targetStatus === 'open' && typeof json.openCount === 'number'
              ? json.openCount
              : fetched.length;
        setTotalCount(exactTotal);
        if (typeof json.openCount === 'number') {
          onOpenCountChange?.(json.openCount);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load reports.');
      } finally {
        setLoading(false);
      }
    },
    [onOpenCountChange]
  );

  useEffect(() => {
    setResolvingId(null);
    void fetchPage(statusFilter, page, pageSize);
  }, [statusFilter, page, pageSize, fetchPage]);

  const updateReportStatus = async (
    report: AdminReportItem,
    nextStatus: ProblemReportStatus,
    adminNote?: string
  ) => {
    setBusyId(report.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          admin_note: adminNote ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Failed to update report.');
      }

      setItems((prev) => prev.filter((item) => item.id !== report.id));
      setTotalCount((c) => Math.max(0, c - 1));
      if (resolvingId === report.id) {
        setResolvingId(null);
      }
      if (report.status === 'open' && nextStatus !== 'open') {
        // Re-fetch authoritative count cleanly via callback decrement + cache invalidation
        invalidateCachePrefix('problems:');
        void fetch('/api/admin/reports?status=open&page=0', { method: 'GET' })
          .then((r) => (r.ok ? r.json() : null))
          .then((payload: { openCount?: number } | null) => {
            if (payload && typeof payload.openCount === 'number') {
              onOpenCountChange?.(payload.openCount);
            }
          })
          .catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update report.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="inline-flex items-center gap-1.5 text-xs">
          {PROBLEM_REPORT_STATUSES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`mono min-h-[36px] rounded-[2px] border px-3 py-1 text-[11px] font-medium transition-colors ${
                statusFilter === st
                  ? 'border-gold bg-gold/10 text-gold'
                  : 'border-line text-muted hover:border-line-strong hover:text-fg'
              }`}
            >
              {reportStatusLabel(st, uiLang)}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">
          {pick(
            uiLang,
            'Antrean moderasi khusus admin',
            'Admin-only moderation queue'
          )}
        </span>
      </div>

      {error && <ErrorNote message={error} />}

      <Panel>
        {loading && items.length === 0 ? (
          <Loading />
        ) : items.length === 0 ? (
          <EmptyState>
            {pick(
              uiLang,
              'Tidak ada laporan di antrean ini.',
              'No reports in this queue.'
            )}
          </EmptyState>
        ) : (
          <div className="divide-y divide-line/80">
            {items.map((item) => {
              const probCode = item.problem?.code ?? item.problem_id.slice(0, 8);
              const resolvedTitle = resolveLocalizedTitle(
                {
                  code: probCode,
                  title_id: item.problem?.title_id,
                  title_en: item.problem?.title_en,
                },
                uiLang
              );
              const isResolving = resolvingId === item.id;
              const isBusy = busyId === item.id;

              return (
                <article key={item.id} className="space-y-3 py-4 first:pt-2 last:pb-2">
                  {/* Top Metadata Line */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={item.problem?.code ? `/problems/${item.problem.code}` : `/setter/${item.problem_id}`}
                        className="mono font-semibold text-gold hover:underline"
                      >
                        {probCode}
                      </Link>
                      <span className="font-medium text-fg">{resolvedTitle.text}</span>
                      <LangFallbackBadge
                        isFallback={resolvedTitle.isFallback}
                        sourceLang={resolvedTitle.sourceLang}
                        uiLang={uiLang}
                      />
                      {item.is_locked && (
                        <span className="mono inline-flex items-center gap-1 rounded-[2px] border border-line bg-panel px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted">
                          <Lock className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                          <span>{pick(uiLang, 'Terkunci', 'Locked')}</span>
                        </span>
                      )}
                      <span className="mono rounded-[2px] border border-line-strong bg-canvas px-1.5 py-0.5 text-[10px] text-muted">
                        {reportCategoryLabel(item.category, uiLang)}
                      </span>
                    </div>

                    <div className="mono tabular-nums flex items-center gap-2 text-[11px] text-subtle">
                      {item.reporter_handle && <span>@{item.reporter_handle}</span>}
                      <span>{formatDateTime(item.created_at, uiLang)}</span>
                    </div>
                  </div>

                  {/* Report Details */}
                  <p className="whitespace-pre-wrap rounded-[2px] border border-line bg-panel/50 px-3.5 py-2.5 text-xs leading-relaxed text-fg">
                    {item.details}
                  </p>

                  {item.admin_note && (
                    <div className="border-l-2 border-gold bg-gold/5 px-3 py-1.5 text-xs text-muted">
                      <span className="font-semibold text-fg">
                        {pick(uiLang, 'Catatan Admin:', 'Admin Note:')}{' '}
                      </span>
                      {item.admin_note}
                    </div>
                  )}

                  {/* Inline Resolve Note Input */}
                  {isResolving && item.status === 'open' && (
                    <div className="space-y-2 rounded-[2px] border border-line bg-panel p-3">
                      <input
                        type="text"
                        maxLength={REPORT_ADMIN_NOTE_MAX}
                        value={noteByReport[item.id] ?? ''}
                        onChange={(e) =>
                          setNoteByReport((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder={pick(
                          uiLang,
                          'Catatan admin opsional...',
                          'Optional admin note...'
                        )}
                        className="input text-base md:text-xs"
                      />
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setResolvingId(null)}
                          className="btn-ghost min-h-[36px] px-3 py-1 text-xs"
                        >
                          {pick(uiLang, 'Batal', 'Cancel')}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updateReportStatus(item, 'resolved', noteByReport[item.id] ?? '')
                          }
                          className="btn-gold min-h-[36px] px-3.5 py-1 text-xs"
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>
                            {pick(uiLang, 'Konfirmasi Selesai', 'Confirm Resolve')}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Action Row */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/setter/${item.problem_id}`}
                      className="btn-ghost min-h-[36px] px-3 py-1 text-xs"
                    >
                      <span>{pick(uiLang, 'Edit Soal', 'Edit Problem')}</span>
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                    </Link>

                    {item.status === 'open' && !isResolving && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setResolvingId(item.id)}
                          className="btn-gold min-h-[36px] px-3 py-1 text-xs"
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{pick(uiLang, 'Selesai', 'Resolve')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateReportStatus(item, 'dismissed')}
                          className="btn-ghost min-h-[36px] px-3 py-1 text-xs text-muted hover:text-wa"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{pick(uiLang, 'Abaikan', 'Dismiss')}</span>
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <Pagination
          currentPage={page}
          totalItems={totalCount}
          pageSize={pageSize}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          itemLabel={{ en: 'reports', id: 'laporan' }}
          locale={uiLang}
          className="mt-4"
        />
      </Panel>
    </div>
  );
}
