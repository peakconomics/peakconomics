'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { formatNormalizedScore } from '@/lib/contest-scoring';
import { pick } from '@/lib/i18n/dictionary';
import type { Contest, ContestParticipant, UiLanguage } from '@/lib/types';

export function formatCompactDuration(
  seconds: number | null | undefined,
  locale: UiLanguage
): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const total = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const secUnit = locale === 'id' ? 'd' : 's';
  const hrUnit = locale === 'id' ? 'j' : 'h';

  if (hrs > 0) {
    return `${hrs}${hrUnit} ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}${secUnit}`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}${secUnit}`;
}

export interface ContestEloSummaryProps {
  contest: Contest;
  participant: ContestParticipant;
  /** Normalized 0..100 score (DB column or backward-compatible computed fallback). */
  normalizedScore: number;
  maxViolations: number;
  uiLang: UiLanguage;
}

export function ContestEloSummary({
  contest,
  participant,
  normalizedScore,
  maxViolations,
  uiLang,
}: ContestEloSummaryProps) {
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const eloStatus = contest.rated ? (participant.elo_status ?? 'pending_window') : 'unrated';
  const breakdown = participant.elo_breakdown ?? null;
  const isProvisional =
    eloStatus === 'finalized' &&
    breakdown !== null &&
    typeof breakdown.contests_completed_before === 'number' &&
    breakdown.contests_completed_before < 5;

  const durationSec =
    typeof participant.duration_seconds === 'number' && Number.isFinite(participant.duration_seconds)
      ? participant.duration_seconds
      : typeof participant.penalty_minutes === 'number'
        ? participant.penalty_minutes * 60
        : null;

  const delta = participant.elo_delta ?? 0;
  const signedDelta = delta > 0 ? `+${delta}` : String(delta);
  const deltaPillClass =
    delta > 0
      ? 'border-[#8EB297] bg-[#DCECE2] text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231] dark:text-[#A6D8B4]'
      : delta < 0
        ? 'border-[#C95B4C]/60 bg-[#C95B4C]/15 text-[#B24336] dark:text-[#E6887B]'
        : 'border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-muted';

  return (
    <div className="space-y-3 py-3">
      {/* Responsive 5-Card Summary Strip (TOTAL SKOR + ELO KOMPETITIF side-by-side) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {/* 1. TOTAL SKOR (/ 100) */}
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5">
          <div className="eyebrow">{pick(uiLang, 'Total Skor', 'Total Score')}</div>
          <div className="mono mt-1 flex items-baseline gap-1 tabular-nums">
            <span className="text-2xl font-semibold text-gold">
              {formatNormalizedScore(normalizedScore)}
            </span>
            <span className="text-xs text-muted">/ 100</span>
          </div>
        </div>

        {/* 2. ELO KOMPETITIF */}
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="eyebrow">{pick(uiLang, 'Elo Kompetitif', 'Competitive Elo')}</div>
            {isProvisional && (
              <span className="mono rounded-sm border border-[var(--accent-primary)]/40 bg-[var(--accent-gold-soft)] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-[var(--accent-primary)]">
                {pick(uiLang, 'Sementara', 'Provisional')}
              </span>
            )}
          </div>

          {eloStatus === 'finalized' &&
          typeof participant.elo_before === 'number' &&
          typeof participant.elo_after === 'number' ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className="mono text-sm font-semibold text-fg tabular-nums">
                {participant.elo_before} → {participant.elo_after}
              </span>
              <span
                className={`mono inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${deltaPillClass}`}
              >
                {signedDelta}
              </span>
            </div>
          ) : eloStatus === 'pending_window' ? (
            <div className="mt-1">
              <div className="text-sm font-medium text-[var(--accent-primary)]">
                {pick(uiLang, 'Menunggu', 'Pending')}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                {pick(uiLang, 'Dihitung setelah kontes berakhir', 'Updates after contest ends')}
              </p>
            </div>
          ) : eloStatus === 'pending_essay' ? (
            <div className="mt-1">
              <div className="text-sm font-medium text-[var(--accent-primary)]">
                {pick(uiLang, 'Menunggu Penilaian', 'Pending Grading')}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                {pick(uiLang, 'Menunggu penilaian esai selesai', 'Awaiting essay grading')}
              </p>
            </div>
          ) : (
            <div className="mt-1.5 text-sm font-medium text-muted">
              {pick(uiLang, 'Tidak Dinilai', 'Unrated')}
            </div>
          )}
        </div>

        {/* 3. STATUS SELESAI */}
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5">
          <div className="eyebrow">{pick(uiLang, 'Status Selesai', 'Finish Status')}</div>
          <div className="mt-1.5 text-sm font-medium text-fg">
            {participant.finish_reason === 'timeout'
              ? pick(uiLang, 'Waktu Habis', 'Time Expired')
              : participant.finish_reason === 'tab_violation'
                ? pick(uiLang, 'Batas Tab-Lock', 'Tab-Lock Auto-Submit')
                : pick(uiLang, 'Dikumpulkan Manual', 'Submitted Manually')}
          </div>
        </div>

        {/* 4. WAKTU */}
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5">
          <div className="eyebrow">{pick(uiLang, 'Waktu', 'Time')}</div>
          <div className="mono mt-1 text-lg font-medium text-fg tabular-nums">
            {formatCompactDuration(durationSec, uiLang)}
          </div>
        </div>

        {/* 5. PELANGGARAN TAB-LOCK */}
        <div className="col-span-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5 sm:col-span-1">
          <div className="eyebrow">{pick(uiLang, 'Pelanggaran Tab-Lock', 'Tab-Lock Strikes')}</div>
          <div
            className={`mono mt-1 text-lg font-medium tabular-nums ${
              participant.tab_switch_count > 0 ? 'text-wa' : 'text-ac'
            }`}
          >
            {participant.tab_switch_count} / {maxViolations}
          </div>
        </div>
      </div>

      {/* Collapsible Elo Calculation Breakdown */}
      {eloStatus === 'finalized' && breakdown && (
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)]">
          <button
            type="button"
            onClick={() => setBreakdownOpen((v) => !v)}
            aria-expanded={breakdownOpen}
            className="flex w-full items-center justify-between gap-2 rounded-sm px-3.5 py-2 text-left text-xs font-medium text-muted outline-none transition-colors hover:text-fg focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)]"
          >
            <span>
              {pick(uiLang, 'Lihat Rincian Perhitungan Elo', 'View Elo Calculation Breakdown')}
            </span>
            {breakdownOpen ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {breakdownOpen && (
            <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-[var(--border-hairline)] px-3.5 py-3 text-xs sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">{pick(uiLang, 'Skor Ujian', 'Exam Score')}</span>
                <span className="mono font-medium text-fg tabular-nums">
                  {(breakdown.S_exam * 100).toFixed(1)}%
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">
                  {pick(uiLang, 'Kesulitan Ujian', 'Exam Difficulty')}
                </span>
                <span className="mono font-medium text-fg tabular-nums">
                  {Math.round(breakdown.R_exam)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">
                  {pick(uiLang, 'Ekspektasi Skor Ujian', 'Expected Exam Score')}
                </span>
                <span className="mono font-medium text-fg tabular-nums">
                  {(breakdown.E_exam * 100).toFixed(1)}%
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">
                  {pick(uiLang, 'Peringkat & Bobot Peserta', 'Field Rank & Weight')}
                </span>
                <span className="mono text-right font-medium text-fg tabular-nums">
                  {breakdown.w_field > 0 && breakdown.rank !== null
                    ? uiLang === 'id'
                      ? `Peringkat ${breakdown.rank} / ${breakdown.participant_count} (w = ${breakdown.w_field.toFixed(2)})`
                      : `Rank ${breakdown.rank} / ${breakdown.participant_count} (w = ${breakdown.w_field.toFixed(2)})`
                    : pick(
                        uiLang,
                        'Tidak digunakan (N < 4 atau Open Window)',
                        'Not used (N < 4 or Open Window)'
                      )}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">{pick(uiLang, 'Faktor K', 'K-Factor')}</span>
                <span className="mono font-medium text-fg tabular-nums">{breakdown.K}</span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">
                  {pick(uiLang, 'Skor Gabungan vs Ekspektasi', 'Combined Actual vs Expected')}
                </span>
                <span className="mono font-medium text-fg tabular-nums">
                  {(breakdown.S_total * 100).toFixed(1)}% vs {(breakdown.E_total * 100).toFixed(1)}%
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 sm:col-span-2 sm:border-t sm:border-[var(--border-hairline)] sm:pt-2">
                <span className="text-muted">
                  {pick(uiLang, 'Perubahan Rating (batas [-150, +150])', 'Rating Change (clamped [-150, +150])')}
                </span>
                <span
                  className={`mono font-semibold tabular-nums ${
                    delta > 0 ? 'text-ac' : delta < 0 ? 'text-wa' : 'text-fg'
                  }`}
                >
                  {signedDelta}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
