'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, Strikethrough, X } from 'lucide-react';
import { getChoiceVerdictClasses, getChoiceVerdictState } from '@/lib/contest-engine';
import { pick, resolveBilingualPair, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { PublicSpec, QuestionFormat, UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { ControllableAnswerPreview } from './ControllableAnswerPreview';

export interface McqGradedOutcome {
  verdict: 'AC' | 'WA' | 'PR';
  submittedIds: string[];
  correctOptionIds?: string[];
  nonce: number;
}

interface McqSolverProps {
  spec: Extract<PublicSpec, { format: 'MCQ' }>;
  questionFormat?: QuestionFormat;
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  submitting: boolean;
  cooldownSeconds?: number;
  /** Controlled selection lifted above full-screen wrapper to guarantee zero state loss. */
  selectedOptionIds?: string[];
  onChangeSelectedOptionIds?: (ids: string[]) => void;
  /** Strictly populated post-submission from server grading response; switches option bars from gold to green/red. */
  gradedOutcome?: McqGradedOutcome | null;
  onSubmit: (selectedOptionIds: string[]) => void;
}

const FORMAT_KEY_ROWS: Record<
  'sebab_akibat' | 'kompleks_1234',
  Array<{ letter: string; id: string; en: string }>
> = {
  sebab_akibat: [
    {
      letter: 'A',
      id: 'Pernyataan benar, alasan benar, dan keduanya memiliki hubungan sebab-akibat.',
      en: 'Both statement and reason are true, and the reason explains the statement.',
    },
    {
      letter: 'B',
      id: 'Pernyataan benar, alasan benar, tetapi tidak memiliki hubungan sebab-akibat.',
      en: 'Both are true, but the reason does not explain the statement.',
    },
    {
      letter: 'C',
      id: 'Pernyataan benar dan alasan salah.',
      en: 'Statement is true; reason is false.',
    },
    {
      letter: 'D',
      id: 'Pernyataan salah dan alasan benar.',
      en: 'Statement is false; reason is true.',
    },
    {
      letter: 'E',
      id: 'Pernyataan dan alasan keduanya salah.',
      en: 'Both statement and reason are false.',
    },
  ],
  kompleks_1234: [
    {
      letter: 'A',
      id: 'Pernyataan (1), (2), dan (3) benar.',
      en: 'Statements (1), (2), and (3) are correct.',
    },
    {
      letter: 'B',
      id: 'Pernyataan (1) dan (3) benar.',
      en: 'Statements (1) and (3) are correct.',
    },
    {
      letter: 'C',
      id: 'Pernyataan (2) dan (4) benar.',
      en: 'Statements (2) and (4) are correct.',
    },
    {
      letter: 'D',
      id: 'Hanya pernyataan (4) yang benar.',
      en: 'Statement (4) only is correct.',
    },
    {
      letter: 'E',
      id: 'Semua pernyataan (1), (2), (3), dan (4) benar.',
      en: 'All statements (1), (2), (3), and (4) are correct.',
    },
  ],
};

export function McqSolver({
  spec,
  questionFormat = 'standard',
  statementLang,
  onChangeStatementLang,
  uiLang,
  submitting,
  cooldownSeconds = 0,
  selectedOptionIds,
  onChangeSelectedOptionIds,
  gradedOutcome = null,
  onSubmit,
}: McqSolverProps) {
  const options = spec.options ?? [];
  const [internalSelected, setInternalSelected] = useState<string[]>([]);
  const isControlled = Array.isArray(selectedOptionIds) && typeof onChangeSelectedOptionIds === 'function';
  const selected = isControlled ? selectedOptionIds : internalSelected;
  const updateSelected = useCallback(
    (updater: (prev: string[]) => string[]) => {
      if (isControlled) {
        onChangeSelectedOptionIds(updater(selectedOptionIds));
      } else {
        setInternalSelected(updater);
      }
    },
    [isControlled, onChangeSelectedOptionIds, selectedOptionIds]
  );
  const [eliminated, setEliminated] = useState<Set<string>>(() => new Set());
  const [dirtyAfterGrade, setDirtyAfterGrade] = useState(false);

  const hasFormatKey = questionFormat === 'sebab_akibat' || questionFormat === 'kompleks_1234';
  const formatKeyStorageKey = hasFormatKey ? `peak_seen_format_key_${questionFormat}` : null;
  const [formatKeyOpen, setFormatKeyOpen] = useState<boolean>(false);

  // Expand Format Key by default on first visit for `sebab_akibat` / `kompleks_1234`
  useEffect(() => {
    if (!formatKeyStorageKey) {
      setFormatKeyOpen(false);
      return;
    }
    try {
      setFormatKeyOpen(window.localStorage.getItem(formatKeyStorageKey) !== '1');
    } catch {
      setFormatKeyOpen(true);
    }
  }, [formatKeyStorageKey]);

  // Whenever a fresh grading outcome arrives, show the Green/Red verdict state cleanly
  // and mark the format key as seen for subsequent visits
  useEffect(() => {
    if (gradedOutcome) {
      setDirtyAfterGrade(false);
      if (formatKeyStorageKey) {
        try {
          window.localStorage.setItem(formatKeyStorageKey, '1');
        } catch {
          // ignore storage errors
        }
      }
    }
  }, [gradedOutcome?.nonce, gradedOutcome, formatKeyStorageKey]);

  const toggleFormatKey = () => {
    setFormatKeyOpen((prev) => {
      const next = !prev;
      if (!next && formatKeyStorageKey) {
        try {
          window.localStorage.setItem(formatKeyStorageKey, '1');
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  };

  const activeGraded = !submitting && !dirtyAfterGrade ? gradedOutcome : null;

  const toggle = useCallback(
    (id: string) => {
      if (submitting) return;
      setDirtyAfterGrade(true);
      // Selecting an eliminated option un-eliminates it smoothly
      setEliminated((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (spec.multiSelect) {
        updateSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      } else {
        updateSelected(() => [id]);
      }
    },
    [spec.multiSelect, submitting, updateSelected]
  );

  const toggleEliminate = useCallback(
    (id: string) => {
      if (submitting) return;
      setEliminated((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
      // Also deselect if user just crossed out their chosen option
      updateSelected((prev) => prev.filter((x) => x !== id));
    },
    [submitting, updateSelected]
  );

  // Keyboard shortcuts: 1–6 or A–F to select option; Enter to submit
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Enter') {
        if (!submitting && cooldownSeconds <= 0 && selected.length > 0) {
          e.preventDefault();
          onSubmit(selected);
        }
        return;
      }

      const upper = e.key.toUpperCase();
      if (/^[1-6]$/.test(upper)) {
        const idx = Number(upper) - 1;
        const opt = options[idx];
        if (opt) {
          e.preventDefault();
          toggle(opt.id);
        }
        return;
      }

      if (/^[A-F]$/.test(upper)) {
        const opt = options.find((o) => o.id.toUpperCase() === upper);
        if (opt) {
          e.preventDefault();
          toggle(opt.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [options, selected, submitting, cooldownSeconds, toggle, onSubmit]);

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          {spec.multiSelect
            ? pick(uiLang, 'Pilih semua jawaban yang benar.', 'Select all correct options.')
            : pick(uiLang, 'Pilih satu jawaban yang paling tepat.', 'Select the single best option.')}
        </span>
        <span className="mono hidden text-[10px] uppercase tracking-wider text-subtle sm:inline">
          {pick(uiLang, 'Pintasan: A–F / 1–6 · Klik kanan coret', 'Keys: A–F / 1–6 · Right-click eliminate')}
        </span>
      </div>

      {/* Collapsible Inline Format Key (A-E) for Sebab-Akibat and Kompleks 1-2-3-4 */}
      {hasFormatKey && (
        <div className="rounded-[2px] border border-line bg-panel/60">
          <button
            type="button"
            onClick={toggleFormatKey}
            aria-expanded={formatKeyOpen}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:text-gold md:min-h-0"
          >
            <span className="mono text-[11px] uppercase tracking-[0.1em] text-gold">
              {pick(uiLang, 'Panduan Pilihan (A-E)', 'Format Key (A-E)')}
            </span>
            <ChevronDown
              strokeWidth={1.5}
              className={`h-3.5 w-3.5 text-muted transition-transform ${formatKeyOpen ? 'rotate-180' : ''}`}
            />
          </button>
          {formatKeyOpen && (
            <dl className="divide-y divide-line/60 border-t border-line px-3 py-1.5 text-xs">
              {FORMAT_KEY_ROWS[questionFormat].map((row) => (
                <div key={row.letter} className="flex items-baseline gap-2.5 py-1.5">
                  <dt className="mono w-4 shrink-0 font-semibold text-gold">{row.letter}</dt>
                  <dd className="leading-relaxed text-muted">
                    {uiLang === 'id' ? row.id : row.en}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      <div className="space-y-2">
        {options.map((opt) => {
          const checked = selected.includes(opt.id);
          const isEliminated = eliminated.has(opt.id);
          const verdictState = getChoiceVerdictState({
            optionId: opt.id,
            selectedIds: selected,
            graded: activeGraded,
          });
          const verdictClasses = getChoiceVerdictClasses(verdictState);
          const optRecord = opt as unknown as {
            id: string;
            labelId?: string;
            labelEn?: string;
            label?: string | { id?: string; en?: string };
          };
          const label =
            resolveBilingualPair(optRecord.labelId, optRecord.labelEn, statementLang, '') ||
            resolveLocalizedText(optRecord.label, statementLang, opt.id);

          const containerClass =
            submitting && !checked
              ? 'pointer-events-none border-line/70 bg-transparent opacity-50'
              : submitting && checked
                ? 'border-gold border-l-[3px] bg-gold/10'
                : activeGraded
                  ? verdictState === 'idle'
                    ? 'border-line/70 bg-transparent opacity-65 hover:opacity-100 hover:border-line-strong hover:bg-panel'
                    : verdictClasses.container
                  : isEliminated
                    ? 'border-line/60 bg-canvas/40 opacity-55'
                    : verdictClasses.container;

          const badgeClass =
            submitting && checked
              ? 'border-gold bg-gold text-[#141A10] font-semibold'
              : activeGraded && verdictState !== 'idle'
                ? verdictClasses.badge
                : isEliminated
                  ? 'border-line text-subtle line-through'
                  : verdictClasses.badge;

          return (
            <div
              key={opt.id}
              onContextMenu={(e) => {
                if (submitting) return;
                e.preventDefault();
                toggleEliminate(opt.id);
              }}
              className={`group flex items-stretch rounded-[2px] border transition-[opacity,border-color,background-color] duration-200 ${containerClass}`}
            >
              <button
                type="button"
                disabled={submitting}
                onClick={() => toggle(opt.id)}
                className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 p-3 text-left disabled:cursor-default sm:gap-3 sm:p-3.5"
              >
                <span
                  className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[11px] font-medium ${badgeClass}`}
                >
                  {opt.id}
                </span>
                <div
                  className={`min-w-0 flex-1 ${
                    isEliminated && !activeGraded ? 'text-subtle line-through decoration-subtle/80' : ''
                  }`}
                >
                  <MarkdownMath
                    content={label}
                    className="problem-prose text-[15px] leading-[1.65] md:text-sm md:leading-relaxed [&>p]:mb-0"
                  />
                  {verdictState === 'correct_selected' && (
                    <div className="mono mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-ac">
                      <Check className="h-3 w-3" strokeWidth={2} />
                      <span>{pick(uiLang, 'Benar', 'Correct')}</span>
                    </div>
                  )}
                  {verdictState === 'wrong_selected' && (
                    <div className="mono mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-wa">
                      <X className="h-3 w-3" strokeWidth={2} />
                      <span>{pick(uiLang, 'Salah', 'Incorrect')}</span>
                    </div>
                  )}
                  {verdictState === 'correct_missed' && (
                    <div className="mono mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-ac">
                      <Check className="h-3 w-3" strokeWidth={2} />
                      <span>{pick(uiLang, 'Jawaban Benar', 'Correct Answer')}</span>
                    </div>
                  )}
                </div>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => toggleEliminate(opt.id)}
                title={
                  isEliminated
                    ? pick(uiLang, 'Pulihkan opsi', 'Restore option')
                    : pick(uiLang, 'Coret / eliminasi opsi', 'Strike out option')
                }
                aria-label={
                  isEliminated
                    ? `Restore option ${opt.id}`
                    : `Eliminate option ${opt.id}`
                }
                aria-pressed={isEliminated}
                className={`flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center border-l border-line/60 transition-colors md:min-h-0 md:w-9 md:min-w-0 ${
                  isEliminated
                    ? 'text-gold hover:text-fg'
                    : 'text-subtle opacity-60 hover:bg-panel-alt hover:text-fg group-hover:opacity-100'
                }`}
              >
                <Strikethrough className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Controllable Live Preview of Selected Option(s) + LaTeX Scratch Verification */}
      <ControllableAnswerPreview
        uiLang={uiLang}
        previewLang={statementLang}
        onChangePreviewLang={onChangeStatementLang}
        answerContent={
          selected.length > 0
            ? selected
                .map((id) => {
                  const found = options.find((o) => o.id === id);
                  if (!found) return `**${id}**`;
                  const optRecord = found as unknown as {
                    id: string;
                    labelId?: string;
                    labelEn?: string;
                    label?: string | { id?: string; en?: string };
                  };
                  const lbl =
                    resolveBilingualPair(optRecord.labelId, optRecord.labelEn, statementLang, '') ||
                    resolveLocalizedText(optRecord.label, statementLang, found.id);
                  return `**${found.id}.** ${lbl}`;
                })
                .join('\n\n')
            : ''
        }
        metaBadge={
          selected.length > 0
            ? `${pick(uiLang, 'Pilihan Aktif', 'Selected Choice')}: ${selected.join(', ')}`
            : pick(uiLang, 'Belum ada opsi dipilih', 'No option selected yet')
        }
        allowFormulaNote
        defaultOpen={false}
        emptyText={pick(
          uiLang,
          'Pilih salah satu opsi di atas untuk meninjau teks dan rumus LaTeX sebelum mengirim.',
          'Select an option above to preview its rendered text and LaTeX before submitting.'
        )}
      />

      <button
        type="button"
        onClick={() => onSubmit(selected)}
        disabled={submitting || selected.length === 0 || cooldownSeconds > 0}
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
