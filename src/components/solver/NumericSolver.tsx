'use client';

import React, { useState } from 'react';
import { pick, t } from '@/lib/i18n/dictionary';
import { isPrefixUnit } from '@/lib/markdown-builders';
import { PublicSpec, UiLanguage } from '@/lib/types';

interface NumericSolverProps {
  spec: Extract<PublicSpec, { format: 'NUMERIC' }>;
  uiLang: UiLanguage;
  submitting: boolean;
  onSubmit: (rawValue: string) => void;
}

export function NumericSolver({ spec, uiLang, submitting, onSubmit }: NumericSolverProps) {
  const [rawValue, setRawValue] = useState('');

  const unit = spec.unit?.trim() ?? '';
  const prefixMode = isPrefixUnit(unit);

  const toleranceText =
    spec.toleranceMode === 'percent'
      ? `±${spec.tolerance}%`
      : `±${spec.tolerance}${unit ? ` ${unit}` : ''}`;

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-2 text-xs text-muted">
        <span>
          {pick(uiLang, 'Toleransi:', 'Tolerance:')}{' '}
          <strong className="mono tabular-nums text-fg">{toleranceText}</strong>
        </span>
        {unit && (
          <span>
            {pick(uiLang, 'Satuan:', 'Unit:')} <strong className="mono text-gold">{unit}</strong>
          </span>
        )}
      </div>

      <div>
        <label className="label">{pick(uiLang, 'Jawaban Numerik', 'Numeric Answer')}</label>
        <div className="flex items-stretch">
          {unit && prefixMode && (
            <span className="mono inline-flex items-center rounded-l-[2px] border border-r-0 border-line bg-panel-alt px-3 text-xs font-semibold text-gold">
              {unit}
            </span>
          )}
          <input
            type="text"
            inputMode="decimal"
            value={rawValue}
            onChange={(e) => setRawValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && rawValue.trim() && !submitting) onSubmit(rawValue);
            }}
            placeholder={pick(uiLang, 'Masukkan angka…', 'Enter number…')}
            className={`input mono font-semibold ${
              unit
                ? prefixMode
                  ? 'rounded-l-none'
                  : 'rounded-r-none'
                : ''
            }`}
          />
          {unit && !prefixMode && (
            <span className="mono inline-flex items-center rounded-r-[2px] border border-l-0 border-line bg-panel-alt px-3 text-xs font-semibold text-gold">
              {unit}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onSubmit(rawValue)}
        disabled={submitting || !rawValue.trim()}
        className="btn-gold w-full py-2.5"
      >
        {submitting ? pick(uiLang, 'Menilai…', 'Grading…') : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
