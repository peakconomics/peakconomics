'use client';

import React, { useState } from 'react';
import { pick, resolveBilingualPair, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { PublicSpec, UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface McqSolverProps {
  spec: Extract<PublicSpec, { format: 'MCQ' }>;
  statementLang: UiLanguage;
  uiLang: UiLanguage;
  submitting: boolean;
  onSubmit: (selectedOptionIds: string[]) => void;
}

export function McqSolver({ spec, statementLang, uiLang, submitting, onSubmit }: McqSolverProps) {
  const [selected, setSelected] = useState<string[]>([]);

  const toggle = (id: string) => {
    if (spec.multiSelect) {
      setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } else {
      setSelected([id]);
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="text-xs text-muted">
        {spec.multiSelect
          ? pick(uiLang, 'Pilih semua jawaban yang benar.', 'Select all correct options.')
          : pick(uiLang, 'Pilih satu jawaban yang paling tepat.', 'Select the single best option.')}
      </div>

      <div className="space-y-2">
        {(spec.options ?? []).map((opt) => {
          const checked = selected.includes(opt.id);
          const optRecord = opt as unknown as {
            id: string;
            labelId?: string;
            labelEn?: string;
            label?: string | { id?: string; en?: string };
          };
          const label =
            resolveBilingualPair(optRecord.labelId, optRecord.labelEn, statementLang, '') ||
            resolveLocalizedText(optRecord.label, statementLang, opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => toggle(opt.id)}
              className={`w-full rounded-[2px] border p-3.5 text-left transition-colors ${
                checked
                  ? 'border-gold border-l-2 bg-gold/10'
                  : 'border-line bg-transparent hover:border-line-strong hover:bg-panel'
              }`}
            >
              <div className="flex items-start gap-3">
                <span
                  className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[11px] font-medium ${
                    checked
                      ? 'border-gold bg-gold text-[#141A10]'
                      : 'border-line-strong text-muted'
                  }`}
                >
                  {opt.id}
                </span>
                <div className="min-w-0 flex-1">
                  <MarkdownMath content={label} className="[&>p]:mb-0 text-sm" />
                </div>
              </div>
            </button>
          );
        })}
      </div>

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
