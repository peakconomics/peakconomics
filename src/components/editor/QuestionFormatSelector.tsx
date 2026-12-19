'use client';

import React from 'react';
import { pick } from '@/lib/i18n/dictionary';
import type { QuestionFormat, UiLanguage } from '@/lib/types';

interface FormatCardDef {
  category: 'MCQ' | 'ESSAY';
  value: QuestionFormat;
  labelId: string;
  labelEn: string;
  hintId: string;
  hintEn: string;
}

const OBJECTIVE_CARDS: FormatCardDef[] = [
  {
    category: 'MCQ',
    value: 'standard',
    labelId: 'Pilihan Ganda',
    labelEn: 'Multiple Choice',
    hintId: 'Pilihan tunggal A sampai F',
    hintEn: 'Classic A to F choices',
  },
  {
    category: 'MCQ',
    value: 'sebab_akibat',
    labelId: 'Sebab-Akibat',
    labelEn: 'Cause and Effect',
    hintId: 'Pernyataan SEBAB Alasan (A sampai E otomatis)',
    hintEn: 'Statement BECAUSE Reason (A to E auto)',
  },
  {
    category: 'MCQ',
    value: 'kompleks_1234',
    labelId: 'Kompleks 1-2-3-4',
    labelEn: 'Multi-Statement (1-2-3-4)',
    hintId: '4 pernyataan bernomor dengan A sampai E otomatis',
    hintEn: '4 numbered statements with auto A to E',
  },
  {
    category: 'MCQ',
    value: 'kompleks_bs',
    labelId: 'Kompleks Benar-Salah',
    labelEn: 'True / False Statements',
    hintId: '3 sampai 5 baris pernyataan Benar/Salah',
    hintEn: '3 to 5 True or False statement rows',
  },
];

const ESSAY_CARDS: FormatCardDef[] = [
  {
    category: 'ESSAY',
    value: 'case_analysis',
    labelId: 'Analisis Kasus',
    labelEn: 'Case Analysis',
    hintId: 'Rubrik studi kasus multi-bagian',
    hintEn: 'Structured multi-part case rubric',
  },
  {
    category: 'ESSAY',
    value: 'derivation',
    labelId: 'Kurva & Perhitungan',
    labelEn: 'Curves & Calculations',
    hintId: 'Derivasi kurva dan hitungan multi-bagian',
    hintEn: 'Multi-part curve and math derivation',
  },
];

export interface QuestionFormatSelectorProps {
  activeCategory: 'MCQ' | 'ESSAY';
  activeFormat: QuestionFormat;
  uiLang: UiLanguage;
  onSelect: (category: 'MCQ' | 'ESSAY', questionFormat: QuestionFormat) => void;
}

/**
 * Unified Question Format selector eliminating the hidden `TYPE` (`MCQ`/`ESSAY`)
 * dropdown so both Objective (4 formats) and Essay (2 multi-part formats) are
 * always visible side-by-side in Setter Studio and Contest Question Modal.
 */
export function QuestionFormatSelector({
  activeCategory,
  activeFormat,
  uiLang,
  onSelect,
}: QuestionFormatSelectorProps) {
  const renderCard = (card: FormatCardDef) => {
    const active = activeCategory === card.category && activeFormat === card.value;
    return (
      <button
        key={card.value}
        type="button"
        aria-pressed={active}
        onClick={() => onSelect(card.category, card.value)}
        className={`min-h-[44px] rounded-[2px] border px-3 py-2.5 text-left transition-colors ${
          active
            ? 'border-gold bg-gold/10 text-fg'
            : 'border-line bg-panel/40 text-muted hover:border-line-strong hover:text-fg'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {uiLang === 'id' ? card.labelId : card.labelEn}
          </span>
          {active && (
            <span className="mono text-[10px] uppercase tracking-wider text-gold">
              {pick(uiLang, 'Aktif', 'Active')}
            </span>
          )}
        </div>
        <div className="mt-0.5 text-[11px] text-subtle">
          {uiLang === 'id' ? card.hintId : card.hintEn}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="label mb-0">{pick(uiLang, 'Format Soal', 'Question Format')}</div>

      {/* Sub-group 1: Objective (Auto-Graded) */}
      <div className="space-y-1.5">
        <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
          {pick(uiLang, 'Objektif (Nilai Otomatis)', 'Objective (Auto-Graded)')}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {OBJECTIVE_CARDS.map(renderCard)}
        </div>
      </div>

      {/* Sub-group 2: Essay (Multi-Part + Automated Review) */}
      <div className="space-y-1.5">
        <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
          {pick(uiLang, 'Esai (Multi-Bagian + Ulasan Otomatis)', 'Essay (Multi-Part + Automated Review)')}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {ESSAY_CARDS.map(renderCard)}
        </div>
      </div>
    </div>
  );
}
