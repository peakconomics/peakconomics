'use client';

import React from 'react';
import { Check, Clock, Minus, X } from 'lucide-react';
import { Verdict } from '@/lib/types';

export function StatusIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === 'AC') {
    return <Check className="h-3.5 w-3.5 text-ac" strokeWidth={2} aria-label="Accepted" />;
  }
  if (verdict === 'WA') {
    return <X className="h-3.5 w-3.5 text-wa" strokeWidth={2} aria-label="Wrong Answer" />;
  }
  if (verdict === 'PR') {
    return <Clock className="h-3.5 w-3.5 text-pr" strokeWidth={1.75} aria-label="Pending Review" />;
  }
  return <Minus className="h-3 w-3 text-subtle/60" strokeWidth={1.5} aria-label="Unsolved" />;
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
