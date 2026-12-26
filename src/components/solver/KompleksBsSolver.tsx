'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { pick, resolveBilingualPair, t } from '@/lib/i18n/dictionary';
import { parseBsSequence, parseKompleksBsPayload, serializeBsSequence } from '@/lib/osn-formats';
import type { UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface KompleksBsSolverProps {
  formatPayload: unknown;
  statementLang: UiLanguage;
  uiLang: UiLanguage;
  submitting: boolean;
  cooldownSeconds?: number;
  /** Controlled True/False answers lifted above full-screen wrapper for zero data loss. */
  bsAnswers?: Record<number, 'T' | 'F'>;
  onChangeBsAnswers?: (next: Record<number, 'T' | 'F'>) => void;
  /** Strictly populated post-submission from server grading response; never passed pre-solve. */
  gradedExpectedSequence?: string | null;
  gradedStatementResults?: boolean[] | null;
  gradedNonce?: number;
  onSubmit: (sequence: string) => void;
}

export function KompleksBsSolver({
  formatPayload,
  statementLang,
  uiLang,
  submitting,
  cooldownSeconds = 0,
  bsAnswers,
  onChangeBsAnswers,
  gradedExpectedSequence,
  gradedStatementResults = null,
  gradedNonce = 0,
  onSubmit,
}: KompleksBsSolverProps) {
  const payload = useMemo(() => parseKompleksBsPayload(formatPayload), [formatPayload]);
  const rows = payload.statements;
  const [internalAnswers, setInternalAnswers] = useState<Record<number, 'T' | 'F'>>({});
  const isControlled = bsAnswers !== undefined && typeof onChangeBsAnswers === 'function';
  const activeMap = isControlled ? bsAnswers : internalAnswers;
  const [dirtyAfterGrade, setDirtyAfterGrade] = useState(false);

  useEffect(() => {
    if (gradedExpectedSequence) {
      setDirtyAfterGrade(false);
    }
  }, [gradedExpectedSequence, gradedNonce]);

  // Sync array length safely if problem switches
  const normalizedAnswers: Array<'T' | 'F' | null> = rows.map((_, i) => activeMap[i] ?? null);
  const answeredCount = normalizedAnswers.filter((v) => v !== null).length;
  const allAnswered = rows.length > 0 && answeredCount === rows.length;

  const expectedChars = useMemo(
    () =>
      !submitting && !dirtyAfterGrade
        ? parseBsSequence(gradedExpectedSequence, rows.length)
        : null,
    [gradedExpectedSequence, rows.length, submitting, dirtyAfterGrade]
  );

  const setRow = (idx: number, val: 'T' | 'F') => {
    if (submitting) return;
    setDirtyAfterGrade(true);
    const nextMap: Record<number, 'T' | 'F'> = { ...activeMap, [idx]: val };
    if (isControlled) {
      onChangeBsAnswers(nextMap);
    } else {
      setInternalAnswers(nextMap);
    }
  };

  const handleSubmit = () => {
    if (!allAnswered || submitting || cooldownSeconds > 0) return;
    const seq = serializeBsSequence(normalizedAnswers as Array<'T' | 'F'>);
    onSubmit(seq);
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          {pick(
            uiLang,
            'Tentukan apakah setiap pernyataan berikut Benar atau Salah.',
            'Mark each statement below as True or False.'
          )}
        </span>
        <span className="mono tabular-nums text-[11px] text-subtle">
          {answeredCount} / {rows.length}
        </span>
      </div>

      <div className="divide-y divide-line/70 rounded-[2px] border border-line">
        {rows.map((row, idx) => {
          const choice = normalizedAnswers[idx];
          const text = resolveBilingualPair(row.id, row.en, statementLang, '');
          const expected = expectedChars ? expectedChars[idx] : null;
          const serverRowMatch =
            !submitting &&
            !dirtyAfterGrade &&
            Array.isArray(gradedStatementResults) &&
            typeof gradedStatementResults[idx] === 'boolean'
              ? gradedStatementResults[idx]
              : null;
          const isMatched =
            serverRowMatch !== null
              ? serverRowMatch
              : expected !== null && choice !== null && expected === choice;
          const isMissed =
            serverRowMatch !== null
              ? !serverRowMatch
              : expected !== null && choice !== null && expected !== choice;
          const tfWord = (val: 'T' | 'F') =>
            val === 'T' ? pick(uiLang, 'Benar', 'True') : pick(uiLang, 'Salah', 'False');

          return (
            <div
              key={idx}
              className={`flex flex-col gap-3 p-3.5 sm:flex-row sm:items-start sm:justify-between ${
                isMatched
                  ? 'border-l-[3px] border-l-[#5F9E6B] bg-[#5F9E6B]/10'
                  : isMissed
                    ? 'border-l-[3px] border-l-[#C95B4C] bg-[#C95B4C]/10'
                    : 'bg-transparent'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="mono tabular-nums mt-0.5 shrink-0 text-xs font-semibold text-subtle">
                  {idx + 1}.
                </span>
                <div className="min-w-0 flex-1">
                  {text.trim() ? (
                    <MarkdownMath
                      content={text}
                      className="problem-prose text-[15px] leading-[1.65] md:text-sm md:leading-relaxed [&>p:last-child]:mb-0"
                    />
                  ) : (
                    <span className="text-xs italic text-subtle">
                      {pick(uiLang, '(Pernyataan kosong)', '(Empty statement)')}
                    </span>
                  )}
                  {(expected !== null || serverRowMatch !== null) && (
                    <div
                      className={`mono mt-1.5 text-[11px] font-medium ${
                        isMatched ? 'text-[#5F9E6B]' : 'text-[#C95B4C]'
                      }`}
                    >
                      {isMatched
                        ? choice
                          ? pick(
                              uiLang,
                              `Benar (${tfWord(choice)})`,
                              `Correct (${tfWord(choice)})`
                            )
                          : pick(uiLang, 'Sesuai kunci', 'Matches key')
                        : expected !== null
                          ? pick(
                              uiLang,
                              `Pilihan Anda: ${choice ? tfWord(choice) : '—'} · Kunci: ${tfWord(expected)}`,
                              `Your pick: ${choice ? tfWord(choice) : '—'} · Expected: ${tfWord(expected)}`
                            )
                          : pick(uiLang, 'Belum sesuai kunci', 'Incorrect')}
                    </div>
                  )}
                </div>
              </div>

              <div
                className="inline-flex shrink-0 items-center self-start rounded-[2px] border border-line sm:self-auto"
                role="group"
                aria-label={`Statement ${idx + 1}`}
              >
                <button
                  type="button"
                  disabled={submitting}
                  aria-pressed={choice === 'T'}
                  onClick={() => setRow(idx, 'T')}
                  className={`min-h-[44px] px-4 py-2 text-sm font-medium transition-[opacity,background-color,color] duration-200 md:min-h-0 md:px-2.5 md:py-1 md:text-xs ${
                    expected !== null
                      ? choice === 'T'
                        ? isMatched
                          ? 'bg-ac font-semibold text-[#111410]'
                          : 'bg-wa font-semibold text-[#F0EDE4]'
                        : expected === 'T'
                          ? 'bg-ac/20 font-semibold text-ac'
                          : 'text-muted hover:bg-panel-alt hover:text-fg'
                      : choice === 'T'
                        ? 'bg-gold font-semibold text-[#141A10]'
                        : submitting
                          ? 'opacity-50 text-muted'
                          : 'text-muted hover:bg-panel-alt hover:text-fg'
                  }`}
                >
                  {pick(uiLang, 'Benar', 'True')}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  aria-pressed={choice === 'F'}
                  onClick={() => setRow(idx, 'F')}
                  className={`min-h-[44px] border-l border-line px-4 py-2 text-sm font-medium transition-[opacity,background-color,color] duration-200 md:min-h-0 md:px-2.5 md:py-1 md:text-xs ${
                    expected !== null
                      ? choice === 'F'
                        ? isMatched
                          ? 'bg-ac font-semibold text-[#111410]'
                          : 'bg-wa font-semibold text-[#F0EDE4]'
                        : expected === 'F'
                          ? 'bg-ac/20 font-semibold text-ac'
                          : 'text-muted hover:bg-panel-alt hover:text-fg'
                      : choice === 'F'
                        ? 'bg-gold font-semibold text-[#141A10]'
                        : submitting
                          ? 'opacity-50 text-muted'
                          : 'text-muted hover:bg-panel-alt hover:text-fg'
                  }`}
                >
                  {pick(uiLang, 'Salah', 'False')}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={submitting || !allAnswered || cooldownSeconds > 0}
        className="btn-gold min-h-[44px] w-full py-2.5"
      >
        {submitting
          ? pick(uiLang, 'Memeriksa...', 'Checking...')
          : cooldownSeconds > 0
            ? uiLang === 'id'
              ? `Tunggu ${cooldownSeconds}d sebelum menjawab lagi`
              : `Wait ${cooldownSeconds}s before retrying`
            : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
