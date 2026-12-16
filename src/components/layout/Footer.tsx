'use client';

import React from 'react';
import Link from 'next/link';
import { Instagram, Mail, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/i18n/dictionary';
import { SITE_CONFIG, SocialPlatform } from '@/lib/site-config';

export function SocialIcon({
  platform,
  className = 'h-3.5 w-3.5',
}: {
  platform: SocialPlatform;
  className?: string;
}) {
  switch (platform) {
    case 'instagram':
      return <Instagram className={className} strokeWidth={1.5} />;
    case 'discord':
      return <MessageCircle className={className} strokeWidth={1.5} />;
    case 'email':
      return <Mail className={className} strokeWidth={1.5} />;
  }
}

export function Footer() {
  const { uiLang } = useAuth();

  return (
    <footer className="relative z-10 mt-auto border-t border-line bg-canvas/85 backdrop-blur-[1px]">
      <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-col gap-1">
          <Link href="/" className="inline-flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Peakconomics"
              width={20}
              height={20}
              className="h-5 w-5 rounded-[2px] border border-line object-cover"
            />
            <span className="font-serif text-base font-medium tracking-tight text-fg">
              {SITE_CONFIG.name}
            </span>
          </Link>
          <p className="text-[11px] tracking-wide text-subtle">
            © {new Date().getFullYear()} {SITE_CONFIG.name} ·{' '}
            {uiLang === 'id' ? SITE_CONFIG.taglineId : SITE_CONFIG.taglineEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <nav className="flex items-center gap-5 text-xs font-medium text-muted">
            <Link href="/problems" className="transition-colors hover:text-gold">
              {t(uiLang, 'nav_problems')}
            </Link>
            <Link href="/contests" className="transition-colors hover:text-gold">
              {t(uiLang, 'nav_contests')}
            </Link>
            <Link href="/daily" className="transition-colors hover:text-gold">
              {t(uiLang, 'nav_daily')}
            </Link>
            <Link href="/guide" className="transition-colors hover:text-gold">
              {t(uiLang, 'nav_guide')}
            </Link>
            <Link href="/about" className="transition-colors hover:text-gold">
              {t(uiLang, 'nav_about')}
            </Link>
          </nav>

          <div className="flex items-center gap-2 border-l border-line pl-5">
            {SITE_CONFIG.socials.map((s) => (
              <a
                key={s.id}
                href={s.href}
                target={s.id === 'email' ? undefined : '_blank'}
                rel={s.id === 'email' ? undefined : 'noopener noreferrer'}
                title={`${s.name} (${s.handle})`}
                aria-label={s.name}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-gold"
              >
                <SocialIcon platform={s.id} className="h-3.5 w-3.5" />
              </a>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
