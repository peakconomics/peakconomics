'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Moon, Sun, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { t, TranslationKey } from '@/lib/i18n/dictionary';
import { isSoundMuted, setSoundMuted, subscribeSoundPref } from '@/lib/sound-fx';
import { PeakconomicsLogo } from './PeakconomicsLogo';

export function Navbar() {
  const pathname = usePathname();
  const { status, profile, uiLang, setUiLang, theme, toggleTheme, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    setMuted(isSoundMuted());
    return subscribeSoundPref(setMuted);
  }, []);

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const infoActive = pathname.startsWith('/guide') || pathname.startsWith('/about');

  const tabs: { href: string; key: TranslationKey; match: (p: string) => boolean; authOnly?: boolean }[] = [
    { href: '/', key: 'nav_home', match: (p) => p === '/' },
    { href: '/contests', key: 'nav_contests', match: (p) => p.startsWith('/contests') },
    { href: '/arena', key: 'nav_arena', match: (p) => p.startsWith('/arena') },
    { href: '/problems', key: 'nav_problems', match: (p) => p.startsWith('/problems') },
    { href: '/submissions', key: 'nav_submissions', match: (p) => p.startsWith('/submissions') },
    { href: '/ranking', key: 'nav_ranking', match: (p) => p.startsWith('/ranking') },
    { href: '/setter', key: 'nav_setter', match: (p) => p.startsWith('/setter'), authOnly: true },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-navline bg-nav">
      <div className="mx-auto flex h-14 max-w-6xl items-stretch justify-between gap-4 px-4">
        <div className="flex min-w-0 items-stretch gap-6">
          <Link href="/" className="flex shrink-0 items-center">
            <PeakconomicsLogo />
          </Link>

          <nav className="hidden items-stretch gap-1 md:flex">
            {tabs
              .filter((tab) => !tab.authOnly || status === 'authed')
              .map((tab) => {
                const active = tab.match(pathname);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className={`flex items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                      active
                        ? 'border-white text-white'
                        : 'border-transparent text-white/70 hover:text-white'
                    }`}
                  >
                    {t(uiLang, tab.key)}
                  </Link>
                );
              })}

            {/* Info Dropdown (/guide & /about) */}
            <div className="relative flex items-stretch">
              <button
                type="button"
                onClick={() => setInfoOpen((o) => !o)}
                className={`flex items-center gap-1 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                  infoActive
                    ? 'border-white text-white'
                    : 'border-transparent text-white/70 hover:text-white'
                }`}
              >
                <span>{t(uiLang, 'nav_info')}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
              {infoOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setInfoOpen(false)} />
                  <div className="absolute left-0 top-full z-50 mt-1 w-44 overflow-hidden rounded-md border border-line bg-panel text-sm shadow-lg">
                    <Link
                      href="/guide"
                      onClick={() => setInfoOpen(false)}
                      className="block px-4 py-2 text-fg hover:bg-panel-alt"
                    >
                      {t(uiLang, 'nav_guide')}
                    </Link>
                    <Link
                      href="/about"
                      onClick={() => setInfoOpen(false)}
                      className="block border-t border-line/60 px-4 py-2 text-fg hover:bg-panel-alt"
                    >
                      {t(uiLang, 'nav_about')}
                    </Link>
                  </div>
                </>
              )}
            </div>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-3 text-sm">
          <div className="flex items-center gap-1 font-medium text-white/60">
            <button
              type="button"
              onClick={() => setUiLang('id')}
              className={uiLang === 'id' ? 'text-white' : 'hover:text-white'}
            >
              ID
            </button>
            <span className="text-white/30">|</span>
            <button
              type="button"
              onClick={() => setUiLang('en')}
              className={uiLang === 'en' ? 'text-white' : 'hover:text-white'}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={toggleSound}
            title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="text-white/70 transition-colors hover:text-white"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="text-white/70 transition-colors hover:text-white"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {status === 'authed' && profile ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 text-white"
              >
                {profile.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={profile.avatar_url}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 rounded-full border border-white/20"
                  />
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 text-xs font-bold">
                    {(profile.handle ?? '?').slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="mono hidden max-w-[120px] truncate text-xs font-semibold sm:inline">
                  {profile.handle ?? '…'}
                </span>
                <ChevronDown className="h-3 w-3 text-white/60" />
              </button>

              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 z-50 mt-2 w-48 overflow-hidden rounded-md border border-line bg-panel text-sm shadow-lg">
                    {profile.handle && (
                      <Link
                        href={`/u/${profile.handle}`}
                        onClick={() => setMenuOpen(false)}
                        className="block px-4 py-2 text-fg hover:bg-panel-alt"
                      >
                        {t(uiLang, 'profile')}
                      </Link>
                    )}
                    <Link
                      href="/setter"
                      onClick={() => setMenuOpen(false)}
                      className="block px-4 py-2 text-fg hover:bg-panel-alt"
                    >
                      {t(uiLang, 'setter_studio')}
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void signOut();
                      }}
                      className="block w-full border-t border-line px-4 py-2 text-left text-fg hover:bg-panel-alt"
                    >
                      {t(uiLang, 'logout')}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : status === 'loading' ? (
            <span className="h-7 w-16" />
          ) : (
            <Link
              href="/login"
              className="rounded-md border border-white/30 px-3 py-1 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              {t(uiLang, 'login')}
            </Link>
          )}
        </div>
      </div>

      {/* Mobile tab row */}
      <nav className="flex gap-1 overflow-x-auto border-t border-navline px-4 md:hidden">
        {tabs
          .filter((tab) => !tab.authOnly || status === 'authed')
          .map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
                tab.match(pathname) ? 'border-white text-white' : 'border-transparent text-white/70'
              }`}
            >
              {t(uiLang, tab.key)}
            </Link>
          ))}
        <Link
          href="/guide"
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
            pathname.startsWith('/guide') ? 'border-white text-white' : 'border-transparent text-white/70'
          }`}
        >
          {t(uiLang, 'nav_guide')}
        </Link>
        <Link
          href="/about"
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
            pathname.startsWith('/about') ? 'border-white text-white' : 'border-transparent text-white/70'
          }`}
        >
          {t(uiLang, 'nav_about')}
        </Link>
      </nav>
    </header>
  );
}
