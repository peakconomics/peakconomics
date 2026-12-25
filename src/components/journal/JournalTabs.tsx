'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { getJakartaDateString } from '@/lib/daily-matcher';
import { t } from '@/lib/i18n/dictionary';

interface JournalTabsProps {
  className?: string;
}

/**
 * Shared 2-tab sub-navigation unifying Read & PDFs (`/journal`) and Peak Trillion (`/trillion`).
 * Reads Peak Trillion completion & streak strictly from existing AuthContext / sessionStorage
 * with zero additional Supabase network requests.
 */
export function JournalTabs({ className = '' }: JournalTabsProps) {
  const pathname = usePathname();
  const { status, profile, uiLang } = useAuth();
  const [todayJakarta, setTodayJakarta] = useState<string | null>(null);
  const [guestCompleted, setGuestCompleted] = useState(false);

  useEffect(() => {
    const today = getJakartaDateString();
    setTodayJakarta(today);
    try {
      const raw = window.sessionStorage.getItem(`peak_trillion_guest_${today}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { completed?: boolean };
        setGuestCompleted(Boolean(parsed?.completed));
      } else {
        setGuestCompleted(false);
      }
    } catch {
      setGuestCompleted(false);
    }
  }, [pathname]);

  const isJournalActive = pathname === '/journal' || pathname.startsWith('/journal/');
  const isTrillionActive =
    pathname === '/trillion' ||
    pathname.startsWith('/trillion/') ||
    pathname === '/daily' ||
    pathname.startsWith('/daily/');

  const authedDoneToday = Boolean(
    todayJakarta &&
      status === 'authed' &&
      profile?.last_daily_date &&
      profile.last_daily_date === todayJakarta
  );
  const completedToday = authedDoneToday || (status !== 'authed' && guestCompleted);
  const streak = status === 'authed' ? Number(profile?.daily_streak ?? 0) : 0;

  return (
    <nav
      aria-label={t(uiLang, 'nav_journal')}
      className={`flex items-center gap-1 border-b border-[var(--border-hairline)] ${className}`}
    >
      <Link
        href="/journal"
        aria-current={isJournalActive ? 'page' : undefined}
        className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-xs font-semibold tracking-wide transition-colors ${
          isJournalActive
            ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
            : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
        }`}
      >
        <span>{t(uiLang, 'journal_tab_read')}</span>
      </Link>

      <Link
        href="/trillion"
        aria-current={isTrillionActive ? 'page' : undefined}
        className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-xs font-semibold tracking-wide transition-colors ${
          isTrillionActive
            ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
            : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
        }`}
      >
        <span>{t(uiLang, 'journal_tab_trillion')}</span>
        {todayJakarta && (
          <span
            className={`mono tabular-nums rounded-[2px] border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${
              completedToday
                ? 'border-[#1F3B2C]/35 bg-[#1F3B2C]/10 text-[#1F3B2C] dark:border-[#8EB297]/35 dark:bg-[#3D5A45]/25 dark:text-[#8EB297]'
                : 'border-[var(--accent-primary)]/40 bg-[var(--surface-recessed)] text-[var(--accent-primary)]'
            }`}
          >
            {completedToday
              ? `${t(uiLang, 'journal_trillion_done')}${streak > 0 ? ` · ${streak}d` : ''}`
              : t(uiLang, 'journal_trillion_unplayed')}
          </span>
        )}
      </Link>
    </nav>
  );
}
