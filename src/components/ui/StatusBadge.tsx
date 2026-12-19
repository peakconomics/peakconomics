'use client';

import React from 'react';
import { Check, Clock, Minus, X } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import { UiLanguage, Verdict } from '@/lib/types';

export function statusVerdictLabel(verdict: Verdict, uiLang: UiLanguage = 'en'): string {
  if (verdict === 'AC') return pick(uiLang, 'Benar', 'Solved');
  if (verdict === 'WA') return pick(uiLang, 'Salah', 'Attempted');
  if (verdict === 'PR') return pick(uiLang, 'Menunggu Ulasan', 'Pending Review');
  return pick(uiLang, 'Belum Dicoba', 'Unattempted');
}

export function StatusIcon({
  verdict,
  uiLang = 'en',
}: {
  verdict: Verdict;
  uiLang?: UiLanguage;
}) {
  const label = statusVerdictLabel(verdict, uiLang);
  if (verdict === 'AC') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-flex items-center justify-center"
      >
        <Check className="h-3.5 w-3.5 text-ac" strokeWidth={2} aria-hidden="true" />
      </span>
    );
  }
  if (verdict === 'WA') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-flex items-center justify-center"
      >
        <X className="h-3.5 w-3.5 text-wa" strokeWidth={2} aria-hidden="true" />
      </span>
    );
  }
  if (verdict === 'PR') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-flex items-center justify-center"
      >
        <Clock className="h-3.5 w-3.5 text-pr" strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex items-center justify-center"
    >
      <Minus className="h-3 w-3 text-subtle/70" strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}

export function VerdictPill({ verdict }: { verdict: Verdict }) {
  const styles: Record<Verdict, string> = {
    AC: 'border-ac/50 text-ac',
    WA: 'border-wa/50 text-wa',
    PR: 'border-pr/50 text-pr',
    UNSOLVED: 'border-line text-muted',
  };
  return (
    <span
      className={`mono inline-block rounded-[2px] border px-1.5 py-0.5 text-[10px] font-medium tracking-wider ${styles[verdict]}`}
    >
      {verdict}
    </span>
  );
}
