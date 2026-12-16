'use client';

import React from 'react';
import Link from 'next/link';
import { Instagram, Mail, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/i18n/dictionary';
import { SITE_CONFIG, SocialPlatform } from '@/lib/site-config';

export function SocialIcon({ platform, className = 'h-4 w-4' }: { platform: SocialPlatform; className?: string }) {
  switch (platform) {
    case 'instagram':
      return <Instagram className={className} />;
    case 'discord':
      return <MessageCircle className={className} />;
    case 'email':
      return <Mail className={className} />;
  }
}

export function Footer() {
  const { uiLang } = useAuth();

  return (
    <footer className="mt-auto border-t border-line bg-panel">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <Link href="/" className="inline-flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Peakconomics"
              width={22}
              height={22}
              className="h-[22px] w-[22px] rounded border border-line object-cover"
            />
            <span className="font-serif text-sm font-black tracking-tight text-fg">
              {SITE_CONFIG.name}
            </span>
          </Link>
          <p className="text-xs text-muted">
            © {new Date().getFullYear()} {SITE_CONFIG.name} ·{' '}
            {uiLang === 'id' ? SITE_CONFIG.taglineId : SITE_CONFIG.taglineEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <nav className="flex items-center gap-4 text-xs font-medium text-muted">
            <Link href="/guide" className="hover:text-gold hover:underline">
              {t(uiLang, 'nav_guide')}
            </Link>
            <Link href="/about" className="hover:text-gold hover:underline">
              {t(uiLang, 'nav_about')}
            </Link>
            <Link href="/problems" className="hover:text-gold hover:underline">
              {t(uiLang, 'nav_problems')}
            </Link>
            <Link href="/contests" className="hover:text-gold hover:underline">
              {t(uiLang, 'nav_contests')}
            </Link>
            <Link href="/daily" className="hover:text-gold hover:underline">
              {t(uiLang, 'nav_daily')}
            </Link>
          </nav>

          <div className="flex items-center gap-2.5 border-l border-line pl-4">
            {SITE_CONFIG.socials.map((s) => (
              <a
                key={s.id}
                href={s.href}
                target={s.id === 'email' ? undefined : '_blank'}
                rel={s.id === 'email' ? undefined : 'noopener noreferrer'}
                title={`${s.name} (${s.handle})`}
                aria-label={s.name}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-panel-alt/60 text-muted transition-colors hover:border-gold/50 hover:text-gold"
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
