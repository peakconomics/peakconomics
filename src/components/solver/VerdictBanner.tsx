'use client';

import React, { forwardRef } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen, CheckCircle2, Clock, Flame, XCircle } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import { formatSignedElo } from '@/lib/elo';
import {
  formatMarathonReasonBadge,
  type MarathonMode,
  type MarathonOutcome,
  type NextProblemPick,
} from '@/lib/marathon-next';
import type { UiLanguage } from '@/lib/types';

export interface VerdictBannerProps {
  id?: string;
  className?: string;
  status: MarathonOutcome;
  correctCount?: number | null;
  totalCount?: number | null;
  isTrueFalse?: boolean;
  yourAnswer?: string | null;
  correctKey?: string | null;
  attemptNumber?: number | null;
  isRated?: boolean;
  eloDelta?: number | null;
  eloBefore?: number | null;
  eloAfter?: number | null;
  ratingTrack?: 'competitive' | 'casual' | 'unrated';
  isSelfAuthored?: boolean;
  sessionStreak?: number;
  hasEditorial: boolean;
  isEditorialOpen: boolean;
  onToggleEditorial: () => void;
  nextPick: NextProblemPick | null;
  marathonMode: MarathonMode;
  onChangeMarathonMode: (mode: MarathonMode) => void;
  onGoNext: () => void;
  uiLang: UiLanguage;
}

const MODE_OPTIONS: readonly { id: MarathonMode; labelId: string; labelEn: string }[] = [
  { id: 'adaptive', labelId: 'Adaptif', labelEn: 'Adaptive' },
  { id: 'harder', labelId: 'Lebih Sulit', labelEn: 'Harder' },
  { id: 'easier', labelId: 'Lebih Mudah', labelEn: 'Easier' },
  { id: 'same_domain', labelId: 'Domain Sama', labelEn: 'Same Domain' },
];

export const VerdictBanner = forwardRef<HTMLDivElement, VerdictBannerProps>(
  function VerdictBanner(
    {
      id = 'verdict-banner',
      className = '',
      status,
      correctCount = null,
      totalCount = null,
      isTrueFalse = false,
      yourAnswer = null,
      correctKey = null,
      attemptNumber = 1,
      isRated = false,
      eloDelta = null,
      eloBefore = null,
      eloAfter = null,
      ratingTrack = 'unrated',
      isSelfAuthored = false,
      sessionStreak = 0,
      hasEditorial,
      isEditorialOpen,
      onToggleEditorial,
      nextPick,
      marathonMode,
      onChangeMarathonMode,
      onGoNext,
      uiLang,
    },
    ref
  ) {
    const toneClasses =
      status === 'correct'
        ? 'border-[var(--border-hairline)] border-l-4 border-l-[#5F9E6B] bg-[#5F9E6B]/10'
        : status === 'partial'
          ? 'border-[var(--border-hairline)] border-l-4 border-l-[#C89B3C] bg-[#C89B3C]/10'
          : status === 'submitted'
            ? 'border-[var(--border-hairline)] border-l-4 border-l-[var(--accent-primary)] bg-[var(--surface-card)]'
            : 'border-[var(--border-hairline)] border-l-4 border-l-[#C95B4C] bg-[#C95B4C]/10';

    const titleColor =
      status === 'correct'
        ? 'text-[#3A7548] dark:text-[#78BA84]'
        : status === 'partial'
          ? 'text-[#8C6514] dark:text-[#E5BD67]'
          : status === 'submitted'
            ? 'text-[var(--accent-primary)]'
            : 'text-[#B24336] dark:text-[#E6887B]';

    const statusTitle =
      status === 'correct'
        ? pick(uiLang, 'Benar', 'Correct')
        : status === 'partial'
          ? uiLang === 'id'
            ? `Sebagian (${correctCount ?? 0}/${totalCount ?? 0})`
            : `Partial (${correctCount ?? 0}/${totalCount ?? 0})`
          : status === 'submitted'
            ? pick(uiLang, 'Terkirim', 'Submitted')
            : pick(uiLang, 'Salah', 'Incorrect');

    const showRatedDelta =
      status !== 'submitted' &&
      isRated &&
      attemptNumber === 1 &&
      !isSelfAuthored &&
      typeof eloDelta === 'number';

    const deltaClass =
      !showRatedDelta || eloDelta === 0
        ? 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)]'
        : eloDelta > 0
          ? 'border-[#5F9E6B]/50 bg-[#5F9E6B]/15 text-[#3A7548] dark:text-[#78BA84]'
          : 'border-[#C95B4C]/50 bg-[#C95B4C]/15 text-[#B24336] dark:text-[#E6887B]';

    const trackShort =
      ratingTrack === 'competitive'
        ? pick(uiLang, 'Kompetitif', 'Comp')
        : 'Casual';

    return (
      <section
        ref={ref}
        id={id}
        role="status"
        aria-live="polite"
        className={`scroll-mt-20 rounded-[2px] border p-4 sm:p-5 ${toneClasses} ${className}`}
      >
        {/* Row 1: Status Title + Inline Tabular Metrics */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {status === 'correct' ? (
              <CheckCircle2 className={`h-5 w-5 shrink-0 ${titleColor}`} strokeWidth={1.8} aria-hidden="true" />
            ) : status === 'submitted' ? (
              <Clock className={`h-5 w-5 shrink-0 ${titleColor}`} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <XCircle className={`h-5 w-5 shrink-0 ${titleColor}`} strokeWidth={1.8} aria-hidden="true" />
            )}
            <h2 className={`font-serif text-lg font-semibold tracking-tight sm:text-xl ${titleColor}`}>
              {statusTitle}
            </h2>

            {/* Casual / Competitive Elo Delta or Practice Pill */}
            {status !== 'submitted' && (
              <span
                className={`mono tabular-nums inline-flex items-center gap-1 rounded-[2px] border px-2 py-0.5 text-xs font-semibold ${deltaClass}`}
              >
                {showRatedDelta ? (
                  <>
                    <span>{formatSignedElo(eloDelta!)}</span>
                    <span className="font-normal opacity-80">
                      {trackShort}
                      {typeof eloBefore === 'number' && typeof eloAfter === 'number'
                        ? ` (${eloBefore} -> ${eloAfter})`
                        : ''}
                    </span>
                  </>
                ) : (
                  <span>{pick(uiLang, 'Latihan', 'Practice')}</span>
                )}
              </span>
            )}

            {/* Session Streak Pill (>= 2) */}
            {sessionStreak >= 2 && (
              <span className="mono tabular-nums inline-flex items-center gap-1 rounded-[2px] border border-[#C89B3C]/50 bg-[#C89B3C]/15 px-2 py-0.5 text-xs font-semibold text-[#8C6514] dark:text-[#E5BD67]">
                <Flame className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                <span>
                  {uiLang === 'id' ? `${sessionStreak} Beruntun` : `${sessionStreak} Streak`}
                </span>
              </span>
            )}
          </div>

          {/* Inline Answer Comparison Metrics (Objective formats) */}
          {status !== 'submitted' && (
            <div className="mono tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
              {isTrueFalse && typeof correctCount === 'number' && typeof totalCount === 'number' ? (
                <>
                  <span>
                    {pick(uiLang, 'Baris Benar:', 'Rows Matched:')}{' '}
                    <strong className="font-semibold text-[var(--text-primary)]">
                      {correctCount}/{totalCount}
                    </strong>
                  </span>
                  {correctKey && (
                    <span>
                      {pick(uiLang, 'Kunci Benar:', 'Correct Key:')}{' '}
                      <strong className="font-semibold text-[var(--text-primary)]">{correctKey}</strong>
                    </span>
                  )}
                </>
              ) : (
                <>
                  {yourAnswer && (
                    <span>
                      {pick(uiLang, 'Jawaban Anda:', 'Your Answer:')}{' '}
                      <strong className="font-semibold text-[var(--text-primary)]">{yourAnswer}</strong>
                    </span>
                  )}
                  {correctKey && (
                    <span>
                      {pick(uiLang, 'Kunci Benar:', 'Correct Key:')}{' '}
                      <strong className="font-semibold text-[var(--text-primary)]">{correctKey}</strong>
                    </span>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Row 2: Action Row (Primary Next Problem + Secondary Editorial Toggle) */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {nextPick ? (
            <button
              type="button"
              onClick={onGoNext}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] bg-[#C89B3C] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-colors hover:bg-[#DDA84B] sm:text-sm"
            >
              <span>{pick(uiLang, 'Soal Berikutnya', 'Next Problem')}</span>
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className="mono hidden rounded-[2px] bg-black/10 px-1.5 py-0.5 text-[11px] font-medium sm:inline">
                {nextPick.problem.code} · {formatMarathonReasonBadge(nextPick, uiLang)}
              </span>
            </button>
          ) : (
            <Link
              href="/problems"
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] bg-[#C89B3C] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-colors hover:bg-[#DDA84B] sm:text-sm"
            >
              <span>{pick(uiLang, 'Kembali ke Arsip Soal', 'Back to Problem Archive')}</span>
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            </Link>
          )}

          {hasEditorial && (
            <button
              type="button"
              onClick={onToggleEditorial}
              aria-expanded={isEditorialOpen}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] sm:text-sm"
            >
              <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.6} aria-hidden="true" />
              <span>
                {isEditorialOpen
                  ? pick(uiLang, 'Tutup Pembahasan', 'Hide Editorial')
                  : pick(uiLang, 'Lihat Pembahasan', 'Show Editorial')}
              </span>
              <kbd className="mono hidden rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)] sm:inline">
                [E]
              </kbd>
            </button>
          )}
        </div>

        {/* Row 3: Marathon Mode Pills */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)]/70 pt-3">
          <span className="mono mr-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
            {pick(uiLang, 'Mode Maraton:', 'Next Mode:')}
          </span>
          {MODE_OPTIONS.map((opt) => {
            const active = marathonMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeMarathonMode(opt.id)}
                className={`rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)]/70 text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {uiLang === 'id' ? opt.labelId : opt.labelEn}
              </button>
            );
          })}
          {nextPick && (
            <span className="mono ml-auto text-[11px] text-[var(--text-muted)] sm:hidden">
              {nextPick.problem.code} · {formatMarathonReasonBadge(nextPick, uiLang)}
            </span>
          )}
        </div>
      </section>
    );
  }
);
