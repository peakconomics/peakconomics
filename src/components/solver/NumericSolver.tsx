'use client';

import React, { useState } from 'react';
import { pick, t } from '@/lib/i18n/dictionary';
import { PublicSpec, UiLanguage } from '@/lib/types';

interface NumericSolverProps {
  spec: Extract<PublicSpec, { format: 'NUMERIC' }>;
  uiLang: UiLanguage;
  submitting: boolean;
  onSubmit: (rawValue: string) => void;
}

export function NumericSolver({ spec, uiLang, submitting, onSubmit }: NumericSolverProps) {
  const [rawValue, setRawValue] = useState('');

  const toleranceText =
    spec.toleranceMode === 'percent'
      ? `±${spec.tolerance}%`
      : `±${spec.tolerance}${spec.unit ? ` ${spec.unit}` : ''}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-panel-alt/50 px-3 py-2 text-xs text-muted">
        <span>
          {pick(uiLang, 'Toleransi:', 'Tolerance:')} <strong className="mono text-fg">{toleranceText}</strong>
        </span>
        {spec.unit && (
          <span>
            {pick(uiLang, 'Satuan:', 'Unit:')} <strong className="mono text-fg">{spec.unit}</strong>
          </span>
        )}
      </div>

      <div>
        <label className="label">{pick(uiLang, 'Jawaban Numerik', 'Numeric Answer')}</label>
        <div className="flex items-stretch">
          <input
            type="text"
            inputMode="decimal"
            value={rawValue}
            onChange={(e) => setRawValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && rawValue.trim() && !submitting) onSubmit(rawValue);
            }}
            placeholder={pick(uiLang, 'Masukkan angka…', 'Enter number…')}
            className="input mono rounded-r-none font-semibold"
          />
          {spec.unit && (
            <span className="mono inline-flex items-center rounded-r-md border border-l-0 border-line bg-panel-alt px-3 text-xs font-semibold text-muted">
              {spec.unit}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onSubmit(rawValue)}
        disabled={submitting || !rawValue.trim()}
        className="btn w-full"
      >
        {submitting ? pick(uiLang, 'Menilai…', 'Grading…') : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
