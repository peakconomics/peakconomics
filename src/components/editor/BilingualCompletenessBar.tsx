'use client';

import React from 'react';
import { Check, Circle } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

export interface LanguageCompletenessChecks {
  title: boolean;
  statementOrParts: boolean;
  keyOrRubric: boolean;
  editorial: boolean;
  count: number;
}

export function buildCompletenessChecks(input: {
  title: boolean;
  statementOrParts: boolean;
  keyOrRubric: boolean;
  editorial: boolean;
}): LanguageCompletenessChecks {
  const count =
    (input.title ? 1 : 0) +
    (input.statementOrParts ? 1 : 0) +
    (input.keyOrRubric ? 1 : 0) +
    (input.editorial ? 1 : 0);
  return { ...input, count };
}

export interface BilingualCompletenessBarProps {
  idChecks: LanguageCompletenessChecks;
  enChecks: LanguageCompletenessChecks;
  activeLang: UiLanguage;
  onSelectLang: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  compact?: boolean;
}

/**
 * Shared bilingual completion indicator rendered identically in Problem Setter Studio
 * and the Contest Question Modal. Clicking `ID: X/4` or `EN: Y/4` switches the active
 * content editing language directly.
 */
export function BilingualCompletenessBar({
  idChecks,
  enChecks,
  activeLang,
  onSelectLang,
  uiLang,
  compact = false,
}: BilingualCompletenessBarProps) {
  const activeChecks = activeLang === 'id' ? idChecks : enChecks;

  const items = [
    { key: 'title', ok: activeChecks.title, label: pick(uiLang, 'Judul', 'Title') },
    {
      key: 'statement',
      ok: activeChecks.statementOrParts,
      label: pick(uiLang, 'Soal / Bagian', 'Statement / Parts'),
    },
    {
      key: 'key',
      ok: activeChecks.keyOrRubric,
      label: pick(uiLang, 'Kunci / Rubrik', 'Key / Rubric'),
    },
    { key: 'editorial', ok: activeChecks.editorial, label: pick(uiLang, 'Pembahasan', 'Editorial') },
  ];

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[2px] border border-line bg-panel/50 ${
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
      }`}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onSelectLang('id')}
          className={`mono tabular-nums inline-flex min-h-[32px] items-center gap-1 rounded-[2px] border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            activeLang === 'id'
              ? 'border-gold bg-gold/10 text-gold'
              : 'border-line bg-canvas text-muted hover:border-line-strong hover:text-fg'
          }`}
        >
          <span>ID: {idChecks.count}/4</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectLang('en')}
          className={`mono tabular-nums inline-flex min-h-[32px] items-center gap-1 rounded-[2px] border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            activeLang === 'en'
              ? 'border-gold bg-gold/10 text-gold'
              : 'border-line bg-canvas text-muted hover:border-line-strong hover:text-fg'
          }`}
        >
          <span>EN: {enChecks.count}/4</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium uppercase tracking-[0.08em]">
        {items.map((item) => (
          <span
            key={item.key}
            className={`inline-flex items-center gap-1.5 ${
              item.ok ? 'text-ac' : 'text-muted'
            }`}
          >
            {item.ok ? (
              <Check className="h-3 w-3 shrink-0 text-ac" strokeWidth={2} />
            ) : (
              <Circle className="h-2.5 w-2.5 shrink-0 text-subtle" strokeWidth={1.75} />
            )}
            <span>{item.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
