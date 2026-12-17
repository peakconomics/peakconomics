'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Strikethrough, X } from 'lucide-react';
import { getChoiceVerdictClasses, getChoiceVerdictState } from '@/lib/contest-engine';
import { pick, resolveBilingualPair, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { PublicSpec, UiLanguage } from '@/lib/types';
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
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  submitting: boolean;
  /** Strictly populated post-submission from server grading response; switches option bars from gold to green/red. */
  gradedOutcome?: McqGradedOutcome | null;
  onSubmit: (selectedOptionIds: string[]) => void;
}

export function McqSolver({
  spec,
  statementLang,
  onChangeStatementLang,
  uiLang,
  submitting,
  gradedOutcome = null,
  onSubmit,
}: McqSolverProps) {
  const options = spec.options ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const [eliminated, setEliminated] = useState<Set<string>>(() => new Set());
  const [dirtyAfterGrade, setDirtyAfterGrade] = useState(false);

  // Whenever a fresh grading outcome arrives, show the Green/Red verdict state cleanly
  useEffect(() => {
    if (gradedOutcome) {
      setDirtyAfterGrade(false);
    }
  }, [gradedOutcome?.nonce, gradedOutcome]);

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
        setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      } else {
        setSelected([id]);
      }
    },
    [spec.multiSelect, submitting]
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
      setSelected((prev) => prev.filter((x) => x !== id));
    },
    [submitting]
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
        if (!submitting && selected.length > 0) {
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
  }, [options, selected, submitting, toggle, onSubmit]);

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
                className="flex min-w-0 flex-1 items-start gap-3 p-3.5 text-left disabled:cursor-default"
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
                  <MarkdownMath content={label} className="text-sm [&>p]:mb-0" />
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
                className={`flex w-9 shrink-0 items-center justify-center border-l border-line/60 transition-colors ${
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
        disabled={submitting || selected.length === 0}
        className="btn-gold w-full py-2.5"
      >
        {submitting ? pick(uiLang, 'Menilai…', 'Grading…') : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
