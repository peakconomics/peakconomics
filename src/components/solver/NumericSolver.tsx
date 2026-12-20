'use client';

import React, { useState } from 'react';
import { pick, t } from '@/lib/i18n/dictionary';
import { parseNumericInput } from '@/lib/grading/engine';
import { isPrefixUnit } from '@/lib/markdown-builders';
import { PublicSpec, UiLanguage } from '@/lib/types';
import { ControllableAnswerPreview } from './ControllableAnswerPreview';

interface NumericSolverProps {
  spec: Extract<PublicSpec, { format: 'NUMERIC' }>;
  statementLang?: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  submitting: boolean;
  cooldownSeconds?: number;
  onSubmit: (rawValue: string) => void;
}

export function NumericSolver({
  spec,
  statementLang,
  onChangeStatementLang,
  uiLang,
  submitting,
  cooldownSeconds = 0,
  onSubmit,
}: NumericSolverProps) {
  const [rawValue, setRawValue] = useState('');

  const unit = spec.unit?.trim() ?? '';
  const prefixMode = isPrefixUnit(unit);

  const toleranceText =
    spec.toleranceMode === 'percent'
      ? `±${spec.tolerance}%`
      : `±${spec.tolerance}${unit ? ` ${unit}` : ''}`;

  const trimmed = rawValue.trim();
  const hasLatexSyntax = /\$|\\/.test(trimmed);
  const parsedNumeric = trimmed ? parseNumericInput(trimmed) : null;

  const formattedPreview = (() => {
    if (!trimmed) return '';
    if (hasLatexSyntax) return trimmed;
    if (!unit) return `\`${trimmed}\``;
    return prefixMode ? `**${unit}** \`${trimmed}\`` : `\`${trimmed}\` **${unit}**`;
  })();

  const nonNumericHint =
    trimmed && parsedNumeric === null
      ? pick(
          uiLang,
          'Pratinjau menampilkan LaTeX/teks secara langsung. Sebelum menekan Kirim, masukkan angka desimal akhir saja (tanpa simbol $ atau satuan).',
          'Preview renders LaTeX/text live. Before clicking Submit, enter only the final decimal number (without $ symbols or units).'
        )
      : null;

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
            disabled={submitting}
            value={rawValue}
            onChange={(e) => setRawValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && rawValue.trim() && !submitting && cooldownSeconds <= 0) {
                onSubmit(rawValue);
              }
            }}
            placeholder={pick(uiLang, 'Masukkan angka…', 'Enter number…')}
            className={`input mono font-semibold transition-colors ${
              submitting ? 'border-gold bg-panel/80' : ''
            } ${unit ? (prefixMode ? 'rounded-l-none' : 'rounded-r-none') : ''}`}
          />
          {unit && !prefixMode && (
            <span className="mono inline-flex items-center rounded-r-[2px] border border-l-0 border-line bg-panel-alt px-3 text-xs font-semibold text-gold">
              {unit}
            </span>
          )}
        </div>
      </div>

      {/* Controllable Live Preview (supports numeric formatting + LaTeX expression check) */}
      <ControllableAnswerPreview
        uiLang={uiLang}
        previewLang={statementLang ?? uiLang}
        onChangePreviewLang={onChangeStatementLang}
        answerContent={formattedPreview}
        metaBadge={`${pick(uiLang, 'Format Numerik', 'Numeric Format')} · ${toleranceText}${unit ? ` · ${unit}` : ''}`}
        warningNote={nonNumericHint}
        allowFormulaNote
        emptyText={pick(
          uiLang,
          'Ketik angka atau rumus $LaTeX$ untuk melihat pratinjau langsung…',
          'Type a number or $LaTeX$ expression to verify live formatting…'
        )}
      />

      <button
        type="button"
        onClick={() => onSubmit(rawValue)}
        disabled={submitting || !rawValue.trim() || cooldownSeconds > 0}
        className="btn-gold w-full py-2.5"
      >
        {submitting
          ? pick(uiLang, 'Menilai…', 'Grading…')
          : cooldownSeconds > 0
            ? uiLang === 'id'
              ? `Tunggu ${cooldownSeconds}d sebelum menjawab lagi`
              : `Wait ${cooldownSeconds}s before retrying`
            : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
