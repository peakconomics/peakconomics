'use client';

import React, { useState } from 'react';
import { pick, t } from '@/lib/i18n/dictionary';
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
    <div className="space-y-3">
      <div className="text-xs text-muted">
        {spec.multiSelect
          ? pick(uiLang, 'Pilih semua jawaban yang benar.', 'Select all correct options.')
          : pick(uiLang, 'Pilih satu jawaban yang paling tepat.', 'Select the single best option.')}
      </div>

      <div className="space-y-2">
        {spec.options.map((opt) => {
          const checked = selected.includes(opt.id);
          const label = statementLang === 'id' ? opt.labelId || opt.labelEn : opt.labelEn || opt.labelId;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => toggle(opt.id)}
              className={`w-full rounded-md border p-3 text-left transition-colors ${
                checked ? 'border-link bg-link/10' : 'border-line bg-panel-alt/40 hover:border-link/50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs font-bold ${
                    checked ? 'border-link bg-accent text-white' : 'border-line bg-panel text-muted'
                  }`}
                >
                  {opt.id}
                </span>
                <div className="min-w-0 flex-1">
                  <MarkdownMath content={label} className="[&>p]:mb-0" />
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
        className="btn w-full"
      >
        {submitting ? pick(uiLang, 'Menilai…', 'Grading…') : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
