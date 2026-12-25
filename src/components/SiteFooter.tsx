'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Instagram, Mail, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/i18n/dictionary';
import { LEGAL_CONFIG } from '@/lib/legal-config';
import { SITE_CONFIG, SocialPlatform } from '@/lib/site-config';
import type { UiLanguage } from '@/lib/types';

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

export function SiteFooter() {
  const { uiLang } = useAuth();
  // Keep SSR legal link text in English so OAuth verification crawlers always discover
  // "Privacy Policy" and "Terms of Service", then match the user's selected uiLang on mount.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  const lang: UiLanguage = hydrated ? uiLang : 'en';

  return (
    <footer className="pkc-site-footer relative mt-auto border-t border-line bg-canvas/85">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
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
              © 2026 {SITE_CONFIG.name} ·{' '}
              {lang === 'id' ? SITE_CONFIG.taglineId : SITE_CONFIG.taglineEn}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <nav
              aria-label={lang === 'id' ? 'Navigasi footer' : 'Footer navigation'}
              className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-medium text-muted"
            >
              <Link
                href="/problems"
                className="inline-flex min-h-[36px] items-center transition-colors hover:text-gold"
              >
                {t(lang, 'nav_problems')}
              </Link>
              <Link
                href="/contests"
                className="inline-flex min-h-[36px] items-center transition-colors hover:text-gold"
              >
                {t(lang, 'nav_contests')}
              </Link>
              <Link
                href="/daily"
                className="inline-flex min-h-[36px] items-center transition-colors hover:text-gold"
              >
                {t(lang, 'nav_daily')}
              </Link>
              <Link
                href="/guide"
                className="inline-flex min-h-[36px] items-center transition-colors hover:text-gold"
              >
                {t(lang, 'nav_guide')}
              </Link>
              <Link
                href="/about"
                className="inline-flex min-h-[36px] items-center transition-colors hover:text-gold"
              >
                {t(lang, 'nav_about')}
              </Link>
            </nav>

            <div className="flex items-center gap-2 border-l border-line pl-4">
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

        {/* Legal & Compliance Strip */}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-line/70 pt-3 text-xs text-muted">
          <span className="text-[11px] text-subtle">
            {lang === 'id'
              ? 'Platform edukatif non-komersial untuk latihan soal dan kompetisi ekonomi.'
              : 'Non-commercial educational economics problem-solving and contest platform.'}
          </span>
          <nav
            aria-label={lang === 'id' ? 'Tautan hukum' : 'Legal links'}
            className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs"
          >
            <Link
              href="/privacy"
              className="inline-flex min-h-[36px] items-center text-muted transition-colors hover:text-gold hover:underline"
            >
              {lang === 'id' ? 'Kebijakan Privasi' : 'Privacy Policy'}
            </Link>
            <Link
              href="/terms"
              className="inline-flex min-h-[36px] items-center text-muted transition-colors hover:text-gold hover:underline"
            >
              {lang === 'id' ? 'Ketentuan Layanan' : 'Terms of Service'}
            </Link>
            <a
              href={`mailto:${LEGAL_CONFIG.contactEmail}`}
              className="inline-flex min-h-[36px] items-center text-muted transition-colors hover:text-gold hover:underline"
            >
              {lang === 'id' ? 'Kontak' : 'Contact'}
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
