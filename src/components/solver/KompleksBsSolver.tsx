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
  /** Strictly populated post-submission from server grading response; never passed pre-solve. */
  gradedExpectedSequence?: string | null;
  gradedNonce?: number;
  onSubmit: (sequence: string) => void;
}

export function KompleksBsSolver({
  formatPayload,
  statementLang,
  uiLang,
  submitting,
  gradedExpectedSequence,
  gradedNonce = 0,
  onSubmit,
}: KompleksBsSolverProps) {
  const payload = useMemo(() => parseKompleksBsPayload(formatPayload), [formatPayload]);
  const rows = payload.statements;
  const [answers, setAnswers] = useState<Array<'T' | 'F' | null>>(() =>
    rows.map(() => null)
  );
  const [dirtyAfterGrade, setDirtyAfterGrade] = useState(false);

  useEffect(() => {
    if (gradedExpectedSequence) {
      setDirtyAfterGrade(false);
    }
  }, [gradedExpectedSequence, gradedNonce]);

  // Sync array length safely if problem switches
  const normalizedAnswers: Array<'T' | 'F' | null> = rows.map((_, i) => answers[i] ?? null);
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
    setAnswers((prev) => {
      const next = rows.map((_, i) => prev[i] ?? null);
      next[idx] = val;
      return next;
    });
  };

  const handleSubmit = () => {
    if (!allAnswered || submitting) return;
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

      <div className="overflow-x-auto rounded-[2px] border border-line">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-panel/60 text-left">
              <th className="mono w-9 px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
                #
              </th>
              <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
                {pick(uiLang, 'Pernyataan', 'Statement')}
              </th>
              <th className="w-36 px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
                {pick(uiLang, 'Benar / Salah', 'True / False')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {rows.map((row, idx) => {
              const choice = normalizedAnswers[idx];
              const text = resolveBilingualPair(row.id, row.en, statementLang, '');
              const expected = expectedChars ? expectedChars[idx] : null;
              const isMatched = expected !== null && choice !== null && expected === choice;
              const isMissed = expected !== null && choice !== null && expected !== choice;

              return (
                <tr
                  key={idx}
                  className={
                    isMatched
                      ? 'bg-ac/5'
                      : isMissed
                        ? 'bg-wa/5'
                        : 'bg-transparent'
                  }
                >
                  <td className="mono tabular-nums px-3 py-3 align-top text-xs font-semibold text-subtle">
                    {idx + 1}
                  </td>
                  <td className="px-3 py-3 align-top">
                    {text.trim() ? (
                      <MarkdownMath content={text} className="text-sm [&>p:last-child]:mb-0" />
                    ) : (
                      <span className="text-xs italic text-subtle">
                        {pick(uiLang, '(Pernyataan kosong)', '(Empty statement)')}
                      </span>
                    )}
                    {expected !== null && (
                      <div
                        className={`mono mt-1.5 text-[11px] font-medium ${
                          isMatched ? 'text-ac' : 'text-wa'
                        }`}
                      >
                        {isMatched
                          ? pick(uiLang, 'Sesuai kunci', 'Matches key')
                          : pick(
                              uiLang,
                              `Kunci: ${expected === 'T' ? 'Benar' : 'Salah'}`,
                              `Key: ${expected === 'T' ? 'True' : 'False'}`
                            )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 align-top text-right">
                    <div
                      className="inline-flex items-center rounded-[2px] border border-line"
                      role="group"
                      aria-label={`Statement ${idx + 1}`}
                    >
                      <button
                        type="button"
                        disabled={submitting}
                        aria-pressed={choice === 'T'}
                        onClick={() => setRow(idx, 'T')}
                        className={`px-2.5 py-1 text-xs font-medium transition-[opacity,background-color,color] duration-200 ${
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
                        className={`border-l border-line px-2.5 py-1 text-xs font-medium transition-[opacity,background-color,color] duration-200 ${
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
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={submitting || !allAnswered}
        className="btn-gold w-full py-2.5"
      >
        {submitting ? pick(uiLang, 'Menilai…', 'Grading…') : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
