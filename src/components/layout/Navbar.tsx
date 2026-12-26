'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  LogOut,
  Mail,
  Menu,
  Moon,
  PenTool,
  Settings,
  SlidersHorizontal,
  Sun,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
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
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [todayJakarta, setTodayJakarta] = useState<string | null>(null);

  const userMenuRef = useRef<HTMLDivElement>(null);
  const infoMenuRef = useRef<HTMLDivElement>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMuted(isSoundMuted());
    setTodayJakarta(getJakartaDateString());
    return subscribeSoundPref(setMuted);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setInfoOpen(false);
    setMobileDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen && !infoOpen && !mobileDrawerOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setInfoOpen(false);
        setMobileDrawerOpen(false);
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
      if (mobileDrawerOpen && !mobileDrawerRef.current?.contains(target)) {
        setMobileDrawerOpen(false);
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
  }, [menuOpen, infoOpen, mobileDrawerOpen]);

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const infoActive = pathname.startsWith('/guide') || pathname.startsWith('/about');
  const canSeeSetterMenu = Boolean(
    profile && (profile.role === 'setter' || profile.role === 'reviewer' || profile.role === 'admin')
  );

  // On `/problems/[code]` (< 768px), ProblemWorkspaceClient renders a single collapsed 44px context bar
  const isProblemDetailPath =
    pathname.startsWith('/problems/') && pathname.length > '/problems/'.length;

  const displayName = profile?.display_name?.trim() || profile?.full_name?.trim() || null;

  const showDailyDot = Boolean(
    todayJakarta &&
      (status !== 'authed' || !profile?.last_daily_date || profile.last_daily_date !== todayJakarta)
  );

  // Exact 4 primary links (+ desktop Info dropdown = 5 desktop items, 4 equal-column mobile Row 2 tabs)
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
    <header
      ref={mobileDrawerRef}
      className={`${isProblemDetailPath ? 'hidden md:block ' : ''}sticky top-0 z-40 border-b border-navline bg-[var(--masthead-bg)]`}
    >
      {/* Row 1: Compact 52px on < 768px, 64px single-row on >= 768px */}
      <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:px-6 md:h-[var(--header-h-desktop)] md:items-stretch md:gap-4 lg:px-8">
        <div className="flex min-w-0 shrink items-center gap-2 md:items-stretch md:gap-6 lg:gap-8">
          <Link
            href="/"
            className="flex min-w-0 shrink items-center rounded-sm border-0 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-canvas)]"
          >
            <PeakconomicsLogo />
          </Link>

          {/* Desktop Navigation (>= 768px): Problems | Contests | Journal | Ranking | Info ⌄ */}
          <nav className="hidden items-stretch gap-1 md:flex" aria-label="Main navigation">
            {tabs.map((tab) => {
              const active = tab.match(pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-[13px] tracking-wide transition-colors lg:px-3 ${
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

            {/* Info Dropdown (/guide & /about) — inline on desktop */}
            <div ref={infoMenuRef} className="relative flex items-stretch">
              <button
                type="button"
                aria-expanded={infoOpen}
                aria-haspopup="menu"
                onClick={() => {
                  setInfoOpen((o) => !o);
                  setMenuOpen(false);
                }}
                className={`flex items-center gap-1 whitespace-nowrap border-b-2 px-2.5 text-[13px] tracking-wide transition-colors lg:px-3 ${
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

        {/* Right Controls: Compact & collision-free at 360px */}
        <div className="flex shrink-0 items-center gap-1.5 text-sm md:gap-3.5">
          {/* Compact ID / EN Toggle */}
          <div className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap px-1.5 text-xs font-medium text-[var(--masthead-text-inactive)] md:gap-1.5 md:px-0 md:text-[11px] md:font-semibold md:tracking-[0.1em]">
            <button
              type="button"
              onClick={() => setUiLang('id')}
              className={`min-h-[32px] px-0.5 transition-colors ${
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
              className={`min-h-[32px] px-0.5 transition-colors ${
                uiLang === 'en'
                  ? 'font-semibold text-[var(--masthead-accent)]'
                  : 'text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
              }`}
            >
              EN
            </button>
          </div>

          {/* Desktop-only Sound & Theme Toggles (moved into mobile menu on < 768px) */}
          <button
            type="button"
            onClick={toggleSound}
            title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="hidden text-[var(--masthead-text-inactive)] transition-colors hover:text-[var(--masthead-text-hover)] md:inline-flex"
          >
            {muted ? (
              <VolumeX className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <Volume2 className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={pick(uiLang, 'Ubah tema', 'Toggle theme')}
            className="hidden text-[var(--masthead-text-inactive)] transition-colors hover:text-[var(--masthead-text-hover)] md:inline-flex"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>

          {/* User Avatar Menu or Compact Guest Sign In */}
          {status === 'authed' && profile ? (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label={pick(uiLang, 'Menu akun', 'Account menu')}
                onClick={() => {
                  setMenuOpen((o) => !o);
                  setInfoOpen(false);
                  setMobileDrawerOpen(false);
                }}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center gap-1 rounded-[2px] px-1 text-[#F0EDE4] transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-1 focus-visible:ring-gold/60 md:gap-2 md:px-1.5"
              >
                <UserAvatar
                  src={profile.avatar_url}
                  name={displayName}
                  handle={profile.handle}
                  size="sm"
                  onDarkNav
                />
                <span className="mono hidden max-w-[110px] truncate text-xs font-medium lg:inline">
                  {profile.handle ?? '…'}
                </span>
                <ChevronDown
                  strokeWidth={1.5}
                  className={`h-3 w-3 text-[#F0EDE4]/70 transition-transform md:h-3.5 md:w-3.5 ${
                    menuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label={pick(uiLang, 'Menu akun', 'Account menu')}
                  className="absolute right-0 top-full z-50 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-[2px] border border-line-strong bg-panel text-sm shadow-xl"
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
            <span className="h-7 w-12 md:w-16" />
          ) : (
            <Link
              href="/login"
              className="inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-sm border border-white/25 px-2.5 text-xs font-medium text-[#F0EDE4] transition-colors hover:border-gold hover:bg-gold hover:text-[#141A10] md:border-gold/60 md:px-3 md:py-1 md:font-semibold"
            >
              {t(uiLang, 'login')}
            </Link>
          )}

          {/* Mobile Menu Trigger (< 768px only) */}
          <button
            type="button"
            aria-expanded={mobileDrawerOpen}
            aria-label={
              mobileDrawerOpen
                ? pick(uiLang, 'Tutup menu', 'Close menu')
                : pick(uiLang, 'Buka menu', 'Open menu')
            }
            onClick={() => {
              setMobileDrawerOpen((o) => !o);
              setMenuOpen(false);
            }}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm text-[var(--masthead-text-inactive)] transition-colors hover:bg-white/5 hover:text-[var(--masthead-text-hover)] md:hidden"
          >
            {mobileDrawerOpen ? (
              <X className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Menu className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>

      {/* Row 1 Mobile Slide-Down Utility & Info Drawer (< 768px only) */}
      {mobileDrawerOpen && (
        <div
          role="region"
          aria-label={pick(uiLang, 'Menu utilitas dan informasi', 'Utilities and info menu')}
          className="border-t border-white/10 bg-[var(--surface-card)] text-[var(--text-primary)] md:hidden"
        >
          <div className="divide-y divide-[var(--border-hairline)] px-4 py-1 text-xs">
            <button
              type="button"
              onClick={toggleSound}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left font-medium"
            >
              <span className="inline-flex items-center gap-2.5">
                {muted ? (
                  <VolumeX className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.6} />
                ) : (
                  <Volume2 className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.6} />
                )}
                <span>
                  {muted
                    ? pick(uiLang, 'Suara: Mati', 'Sound: Off')
                    : pick(uiLang, 'Suara: Aktif', 'Sound: On')}
                </span>
              </span>
              <span className="mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {muted ? pick(uiLang, 'Aktifkan', 'Unmute') : pick(uiLang, 'Bisukan', 'Mute')}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left font-medium"
            >
              <span className="inline-flex items-center gap-2.5">
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.6} />
                ) : (
                  <Moon className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.6} />
                )}
                <span>
                  {theme === 'dark'
                    ? pick(uiLang, 'Mode Gelap', 'Dark Mode')
                    : pick(uiLang, 'Mode Terang', 'Light Mode')}
                </span>
              </span>
              <span className="mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {theme === 'dark'
                  ? pick(uiLang, 'Ke Terang', 'Light')
                  : pick(uiLang, 'Ke Gelap', 'Dark')}
              </span>
            </button>

            <div className="py-1.5">
              <p className="pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {pick(uiLang, 'Info & Panduan', 'Info & Guides')}
              </p>
              <Link
                href="/guide"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex min-h-[44px] items-center font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {t(uiLang, 'nav_guide')}
              </Link>
              <Link
                href="/about"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex min-h-[44px] items-center font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {t(uiLang, 'nav_about')}
              </Link>
              <Link
                href="/privacy"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex min-h-[44px] items-center font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {pick(uiLang, 'Kebijakan Privasi', 'Privacy Policy')}
              </Link>
              <Link
                href="/terms"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex min-h-[44px] items-center font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {pick(uiLang, 'Ketentuan Layanan', 'Terms of Service')}
              </Link>
              <a
                href="mailto:peakconomics@gmail.com"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex min-h-[44px] items-center gap-2 font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)]"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>{pick(uiLang, 'Kontak (peakconomics@gmail.com)', 'Contact (peakconomics@gmail.com)')}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Row 2 (< 768px): Strictly 4 equal-column tabs — zero clipping or horizontal scroll at 360px */}
      <nav
        className="grid h-[40px] grid-cols-4 border-t border-white/10 md:hidden"
        aria-label="Mobile navigation"
      >
        {tabs.map((tab) => {
          const active = tab.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex h-[40px] items-center justify-center gap-1 whitespace-nowrap border-b-2 text-xs font-medium transition-colors ${
                active
                  ? 'border-[var(--masthead-accent)] font-semibold text-[var(--masthead-text-active)]'
                  : 'border-transparent text-[var(--masthead-text-inactive)] hover:text-[var(--masthead-text-hover)]'
              }`}
            >
              <span>{t(uiLang, tab.key)}</span>
              {tab.dot && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--masthead-accent)]"
                  aria-hidden="true"
                />
              )}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
