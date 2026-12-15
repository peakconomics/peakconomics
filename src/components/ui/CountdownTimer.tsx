'use client';

import React, { useEffect, useState } from 'react';

interface CountdownTimerProps {
  targetIso: string;
  onExpire?: () => void;
  className?: string;
}

export function formatRemainingMs(ms: number): string {
  if (ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export function CountdownTimer({ targetIso, onExpire, className = '' }: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  useEffect(() => {
    const compute = () => {
      const diff = new Date(targetIso).getTime() - Date.now();
      setRemainingMs(Math.max(0, diff));
      if (diff <= 0 && onExpire) {
        onExpire();
      }
    };
    compute();
    const timer = setInterval(compute, 1000);
    return () => clearInterval(timer);
  }, [targetIso, onExpire]);

  return (
    <span className={`font-mono tabular-nums ${className}`} suppressHydrationWarning>
      {remainingMs === null ? '--:--:--' : formatRemainingMs(remainingMs)}
    </span>
  );
}
