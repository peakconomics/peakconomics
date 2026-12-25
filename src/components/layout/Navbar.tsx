'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  LogOut,
  Moon,
  PenTool,
  Settings,
  SlidersHorizontal,
  Sun,
  User as UserIcon,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t, TranslationKey } from '@/lib/i18n/dictionary';
import { isSoundMuted, setSoundMuted, subscribeSoundPref } from '@/lib/sound-fx';
import { getJakartaDateString } from '@/lib/daily-matcher';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { PeakconomicsLogo } from './PeakconomicsLogo';

export function Navbar() {
  const pathname = usePathname();
  const { status, profile, uiLang, setUiLang, theme, toggleTheme, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [todayJakarta, setTodayJakarta] = useState<string | null>(null);

  const userMenuRef = useRef<HTMLDivElement>(null);
  const infoMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMuted(isSoundMuted());
    setTodayJakarta(getJakartaDateString());
    return subscribeSoundPref(setMuted);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setInfoOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen && !infoOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setInfoOpen(false);
      }
    };

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (menuOpen && !userMenuRef.current?.contains(target)) {
        setMenuOpen(false);
      }
      if (infoOpen && !infoMenuRef.current?.contains(target)) {
        setInfoOpen(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [menuOpen, infoOpen]);

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const infoActive = pathname.startsWith('/guide') || pathname.startsWith('/about');
  const canSeeSetterMenu = Boolean(
    profile && (profile.role === 'setter' || profile.role === 'reviewer' || profile.role === 'admin')
  );

  const displayName = profile?.display_name?.trim() || profile?.full_name?.trim() || null;

  const showDailyDot = Boolean(
    todayJakarta &&
      (status !== 'authed' || !profile?.last_daily_date || profile.last_daily_date !== todayJakarta)
  );

  // Exact 5-tab financial masthead: Problems | Contests | Journal | Ranking | Info ⌄
  const tabs: { href: string; key: TranslationKey; match: (p: string) => boolean; dot?: boolean }[] = [
    { href: '/problems', key: 'nav_problems', match: (p) => p.startsWith('/problems') || p.startsWith('/submissions') },
    { href: '/contests', key: 'nav_contests', match: (p) => p.startsWith('/contests') },
    {
      href: '/journal',
      key: 'nav_journal',
      match: (p) =>
        p === '/journal' ||
        p.startsWith('/journal/') ||
        p === '/trillion' ||
        p.startsWith('/trillion/') ||
        p === '/daily' ||
        p.startsWith('/daily/'),
      dot: showDailyDot,
    },
    { href: '/ranking', key: 'nav_ranking', match: (p) => p.startsWith('/ranking') },
  ];

  const isCompRated = Boolean(
    profile &&
      (typeof profile.competitive_rated_count === 'number'
        ? profile.competitive_rated_count > 0
        : profile.rating > 0)
  );

  return (
    <header className="sticky top-0 z-40 border-b border-navline bg-[var(--masthead-bg)]">
      <div className="mx-auto flex h-[var(--navbar-height)] max-w-7xl items-stretch justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-stretch gap-8">
          <Link
            href="/"
            className="flex shrink-0 items-center rounded-sm border-0 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-canvas)]"
          >
            <PeakconomicsLogo />
          </Link>

          <nav className="hidden items-stretch gap-1 md:flex" aria-label="Main navigation">
            {tabs.map((tab) => {
              const active = tab.match(pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[13px] tracking-wide transition-colors ${
                    active
                      ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
                      : 'border-transparent font-medium text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
                  }`}
                >
                  <span>{t(uiLang, tab.key)}</span>
                  {tab.dot && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[var(--masthead-accent)]"
                      title={pick(uiLang, 'Edisi hari ini belum dimainkan', "Today's edition unplayed")}
                      aria-label={pick(uiLang, 'Belum dimainkan hari ini', 'Unplayed today')}
                    />
                  )}
                </Link>
              );
            })}

            {/* Info Dropdown (/guide & /about) */}
            <div ref={infoMenuRef} className="relative flex items-stretch">
              <button
                type="button"
                aria-expanded={infoOpen}
                aria-haspopup="menu"
                onClick={() => {
                  setInfoOpen((o) => !o);
                  setMenuOpen(false);
                }}
                className={`flex items-center gap-1 whitespace-nowrap border-b-2 px-3 text-[13px] tracking-wide transition-colors ${
                  infoActive
                    ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
                    : 'border-transparent font-medium text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
                }`}
              >
                <span>{t(uiLang, 'nav_info')}</span>
                <ChevronDown
                  strokeWidth={1.5}
                  className={`h-3.5 w-3.5 transition-transform ${infoOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {infoOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full z-50 mt-0 w-44 border border-line-strong bg-panel text-xs shadow-lg"
                >
                  <Link
                    role="menuitem"
                    href="/guide"
                    onClick={() => setInfoOpen(false)}
                    className="block px-4 py-2.5 font-medium text-fg transition-colors hover:bg-panel-alt"
                  >
                    {t(uiLang, 'nav_guide')}
                  </Link>
                  <Link
                    role="menuitem"
                    href="/about"
                    onClick={() => setInfoOpen(false)}
                    className="block border-t border-line px-4 py-2.5 font-medium text-fg transition-colors hover:bg-panel-alt"
                  >
                    {t(uiLang, 'nav_about')}
                  </Link>
                </div>
              )}
            </div>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-3.5 text-sm">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.1em] text-[var(--masthead-text-inactive)]">
            <button
              type="button"
              onClick={() => setUiLang('id')}
              className={`transition-colors ${
                uiLang === 'id'
                  ? 'font-semibold text-[var(--masthead-accent)]'
                  : 'text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
              }`}
            >
              ID
            </button>
            <span className="text-[var(--masthead-text-inactive)]/55">/</span>
            <button
              type="button"
              onClick={() => setUiLang('en')}
              className={`transition-colors ${
                uiLang === 'en'
                  ? 'font-semibold text-[var(--masthead-accent)]'
                  : 'text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={toggleSound}
            title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="text-[var(--masthead-text-inactive)] transition-colors hover:text-[var(--masthead-text-hover)]"
          >
            {muted ? <VolumeX className="h-4 w-4" strokeWidth={1.5} /> : <Volume2 className="h-4 w-4" strokeWidth={1.5} />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={pick(uiLang, 'Ubah tema', 'Toggle theme')}
            className="text-[var(--masthead-text-inactive)] transition-colors hover:text-[var(--masthead-text-hover)]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
          </button>

          {status === 'authed' && profile ? (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => {
                  setMenuOpen((o) => !o);
                  setInfoOpen(false);
                }}
                className="flex items-center gap-2 rounded-[2px] px-1.5 py-1 text-[#F0EDE4] transition-colors hover:bg-white/5 focus:outline-none focus:ring-1 focus:ring-gold/60"
              >
                <UserAvatar
                  src={profile.avatar_url}
                  name={displayName}
                  handle={profile.handle}
                  size="sm"
                  onDarkNav
                />
                <span className="mono hidden max-w-[120px] truncate text-xs font-medium sm:inline">
                  {profile.handle ?? '…'}
                </span>
                <ChevronDown
                  strokeWidth={1.5}
                  className={`h-3.5 w-3.5 text-[#F0EDE4]/60 transition-transform ${
                    menuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label={pick(uiLang, 'Menu akun', 'Account menu')}
                  className="absolute right-0 top-full z-50 mt-1.5 w-64 rounded-[2px] border border-line-strong bg-panel text-sm shadow-xl"
                >
                  {/* Popover Header */}
                  <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
                    <UserAvatar
                      src={profile.avatar_url}
                      name={displayName}
                      handle={profile.handle}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-serif text-sm font-medium text-fg">
                        {displayName || (profile.handle ? `@${profile.handle}` : 'Peakconomics')}
                      </div>
                      {profile.handle && (
                        <div className="mono truncate text-[11px] text-muted">
                          @{profile.handle}
                        </div>
                      )}
                      <div className="mono tabular-nums mt-1.5 text-[10px] uppercase tracking-[0.08em] text-muted">
                        <span className="text-gold">
                          {pick(uiLang, 'Komp', 'Comp')}{' '}
                          {isCompRated ? profile.rating : t(uiLang, 'unrated')}
                        </span>
                        <span className="mx-1.5 text-subtle">·</span>
                        <span>
                          Casual {(profile.casual_rated_count ?? 0) > 0 ? (profile.casual_elo ?? 1200) : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Primary Navigation Items */}
                  <div className="py-1">
                    {profile.handle && (
                      <Link
                        role="menuitem"
                        href={`/u/${profile.handle}`}
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-fg transition-colors hover:bg-panel-alt"
                      >
                        <UserIcon className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
                        <span>{t(uiLang, 'profile')}</span>
                      </Link>
                    )}

                    <Link
                      role="menuitem"
                      href="/settings?tab=profile"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-fg transition-colors hover:bg-panel-alt"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
                      <span>{t(uiLang, 'customize_profile')}</span>
                    </Link>

                    <Link
                      role="menuitem"
                      href="/settings?tab=preferences"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-fg transition-colors hover:bg-panel-alt"
                    >
                      <Settings className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
                      <span>{t(uiLang, 'settings')}</span>
                    </Link>

                    {canSeeSetterMenu && (
                      <Link
                        role="menuitem"
                        href="/setter"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-fg transition-colors hover:bg-panel-alt"
                      >
                        <PenTool className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                        <span>{t(uiLang, 'setter_studio')}</span>
                      </Link>
                    )}
                  </div>

                  {/* Sign Out */}
                  <div className="border-t border-line py-1">
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void signOut();
                      }}
                      className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-xs font-medium text-muted transition-colors hover:bg-wa/10 hover:text-wa"
                    >
                      <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>{t(uiLang, 'logout')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : status === 'loading' ? (
            <span className="h-7 w-16" />
          ) : (
            <Link
              href="/login"
              className="rounded-[2px] border border-gold/60 px-3 py-1 text-xs font-semibold text-[#F0EDE4] transition-colors hover:bg-gold hover:text-[#141A10]"
            >
              {t(uiLang, 'login')}
            </Link>
          )}
        </div>
      </div>

      {/* Mobile tab row */}
      <nav
        className="flex gap-1 overflow-x-auto border-t border-navline px-4 md:hidden"
        aria-label="Mobile navigation"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={`flex min-h-[44px] items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-xs tracking-wide transition-colors ${
              tab.match(pathname)
                ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
                : 'border-transparent font-medium text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
            }`}
          >
            <span>{t(uiLang, tab.key)}</span>
            {tab.dot && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--masthead-accent)]" aria-hidden="true" />
            )}
          </Link>
        ))}
        <Link
          href="/guide"
          className={`flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3 py-2 text-xs tracking-wide transition-colors ${
            pathname.startsWith('/guide')
              ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
              : 'border-transparent font-medium text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
          }`}
        >
          {t(uiLang, 'nav_guide')}
        </Link>
        <Link
          href="/about"
          className={`flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3 py-2 text-xs tracking-wide transition-colors ${
            pathname.startsWith('/about')
              ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
              : 'border-transparent font-medium text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
          }`}
        >
          {t(uiLang, 'nav_about')}
        </Link>
      </nav>
    </header>
  );
}
