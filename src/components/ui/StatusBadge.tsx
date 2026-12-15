'use client';

import React from 'react';
import { CheckCircle2, Clock, Minus, XCircle } from 'lucide-react';
import { Verdict } from '@/lib/types';

export function StatusIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === 'AC') return <CheckCircle2 className="h-4 w-4 text-ac" aria-label="Accepted" />;
  if (verdict === 'WA') return <XCircle className="h-4 w-4 text-wa" aria-label="Wrong Answer" />;
  if (verdict === 'PR') return <Clock className="h-4 w-4 text-pr" aria-label="Pending Review" />;
  return <Minus className="h-3.5 w-3.5 text-muted/50" aria-label="Unsolved" />;
}

export function VerdictPill({ verdict }: { verdict: Verdict }) {
  const styles: Record<Verdict, string> = {
    AC: 'bg-ac/15 text-ac',
    WA: 'bg-wa/15 text-wa',
    PR: 'bg-pr/15 text-pr',
    UNSOLVED: 'bg-panel-alt text-muted',
  };
  return <span className={`mono rounded px-1.5 py-0.5 text-[11px] font-bold ${styles[verdict]}`}>{verdict}</span>;
}
