'use client';

import React, { useEffect, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp } from 'lucide-react';
import { formatDurationCompact } from '@/lib/contest-qol';
import { formatNormalizedScore } from '@/lib/contest-scoring';
import { pick, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle } from '@/lib/localize';
import type { UiLanguage } from '@/lib/types';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';

interface HardestQuestionItem {
  questionNumber: number;
  problemId: string;
  code: string;
  title_id: string;
  title_en: string;
  accuracyPct: number;
}

interface DiagnosticsPayload {
  participantCount: number;
  avgScore: number;
  highScore: number;
  avgDurationSeconds: number | null;
  totalTabStrikes: number;
  hardestQuestions: HardestQuestionItem[];
}

export interface AdminDiagnosticsCardProps {
  contestId: string;
  participantCount: number;
  uiLang: UiLanguage;
}

export function AdminDiagnosticsCard({
  contestId,
  participantCount,
  uiLang,
}: AdminDiagnosticsCardProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || diag || loading) return;
    let active = true;
    setLoading(true);
    setErr(null);
    fetch(`/api/contests/${encodeURIComponent(contestId)}/diagnostics`, {
      method: 'GET',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as DiagnosticsPayload;
      })
      .then((json) => {
        if (active) setDiag(json);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : 'Failed to load diagnostics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, diag, loading, contestId]);

  if (participantCount < 1) return null;

  return (
    <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-medium text-fg transition-colors hover:text-gold"
      >
        <span className="inline-flex items-center gap-2">
          <BarChart3 className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.7} />
          <span className="mono text-[11px] font-semibold uppercase tracking-[0.12em]">
            {t(uiLang, 'contest_diag_title')}
          </span>
          <span className="mono text-[11px] text-muted tabular-nums">({participantCount})</span>
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 text-muted" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted" />
        )}
      </button>

      {open && (
        <div className="space-y-4 border-t border-[var(--border-hairline)] px-4 py-3.5 text-xs">
          {loading ? (
            <p className="text-muted">
              {pick(uiLang, 'Memuat statistik panitia…', 'Loading diagnostics…')}
            </p>
          ) : err ? (
            <p className="text-wa">{err}</p>
          ) : diag ? (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {t(uiLang, 'contest_diag_avg_score')}
                  </div>
                  <div className="mono mt-1 text-base font-semibold text-fg tabular-nums">
                    {formatNormalizedScore(diag.avgScore)}{' '}
                    <span className="text-[11px] font-normal text-muted">/ 100</span>
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {t(uiLang, 'contest_diag_high_score')}
                  </div>
                  <div className="mono mt-1 text-base font-semibold text-gold tabular-nums">
                    {formatNormalizedScore(diag.highScore)}{' '}
                    <span className="text-[11px] font-normal text-muted">/ 100</span>
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {t(uiLang, 'contest_diag_avg_time')}
                  </div>
                  <div className="mono mt-1 text-base font-semibold text-fg tabular-nums">
                    {formatDurationCompact(diag.avgDurationSeconds, uiLang)}
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {t(uiLang, 'contest_diag_tab_strikes')}
                  </div>
                  <div
                    className={`mono mt-1 text-base font-semibold tabular-nums ${
                      diag.totalTabStrikes > 0 ? 'text-wa' : 'text-ac'
                    }`}
                  >
                    {diag.totalTabStrikes}
                  </div>
                </div>
              </div>

              {diag.hardestQuestions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                    {t(uiLang, 'contest_diag_hardest')}
                  </div>
                  <ul className="divide-y divide-[var(--border-hairline)] rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)]">
                    {diag.hardestQuestions.map((hq) => {
                      const rt = resolveLocalizedTitle(
                        { code: hq.code, title_id: hq.title_id, title_en: hq.title_en },
                        uiLang
                      );
                      return (
                        <li
                          key={hq.problemId}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="mono font-semibold text-gold tabular-nums">
                              #{hq.questionNumber}
                            </span>
                            <span className="truncate font-medium text-fg">{rt.text}</span>
                            <LangFallbackBadge
                              isFallback={rt.isFallback}
                              sourceLang={rt.sourceLang}
                              uiLang={uiLang}
                            />
                          </div>
                          <span className="mono shrink-0 text-[11px] font-semibold text-wa tabular-nums">
                            {hq.accuracyPct}% {pick(uiLang, 'benar', 'correct')}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
