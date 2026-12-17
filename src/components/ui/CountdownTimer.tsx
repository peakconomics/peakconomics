'use client';

import React, { useEffect, useRef, useState } from 'react';
import { computeRemainingMs, formatExamClock, isUrgentExamTime } from '@/lib/contest-engine';

interface CountdownTimerProps {
  targetIso: string;
  /** Optional server offset in ms (`serverNowMs - clientNowMs`) so local clock drift cannot skew the timer. */
  serverOffsetMs?: number;
  /** Highlights the timer in editorial vermilion when under 5 minutes remain. */
  urgentWarning?: boolean;
  onExpire?: () => void;
  className?: string;
}

export function formatRemainingMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  if (days > 0) {
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${days}d ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return formatExamClock(ms);
}

export function CountdownTimer({
  targetIso,
  serverOffsetMs = 0,
  urgentWarning = false,
  onExpire,
  className = '',
}: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const expiredFiredRef = useRef(false);

  useEffect(() => {
    expiredFiredRef.current = false;
    const targetMs = new Date(targetIso).getTime();
    if (!Number.isFinite(targetMs)) {
      setRemainingMs(0);
      return;
    }

    const tick = () => {
      const rem = computeRemainingMs(targetMs, Date.now(), serverOffsetMs);
      setRemainingMs(rem);
      if (rem <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        onExpireRef.current?.();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [targetIso, serverOffsetMs]);

  const urgent = urgentWarning && remainingMs !== null && isUrgentExamTime(remainingMs);

  return (
    <span
      className={`font-mono tabular-nums ${urgent ? 'font-semibold text-wa' : ''} ${className}`}
      suppressHydrationWarning
    >
      {remainingMs === null ? '--:--:--' : formatRemainingMs(remainingMs)}
    </span>
  );
}
