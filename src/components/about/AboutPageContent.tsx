'use client';

import React from 'react';
import Link from 'next/link';
import { BookOpen, Newspaper, PenLine, Timer, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { t, type TranslationKey } from '@/lib/i18n/dictionary';
import { ABOUT_CREATORS } from '@/lib/about-creators';
import { SITE_CONFIG } from '@/lib/site-config';
import { SocialIcon } from '@/components/SiteFooter';

interface GlanceRow {
  labelKey: TranslationKey;
  valueKey: TranslationKey;
}

const GLANCE_ROWS: readonly GlanceRow[] = [
  { labelKey: 'about_glance_languages_label', valueKey: 'about_glance_languages_value' },
  { labelKey: 'about_glance_access_label', valueKey: 'about_glance_access_value' },
  { labelKey: 'about_glance_formats_label', valueKey: 'about_glance_formats_value' },
  { labelKey: 'about_glance_focus_label', valueKey: 'about_glance_focus_value' },
];

interface MissionItem {
  num: '01.' | '02.' | '03.';
  bodyKey: TranslationKey;
}

const MISSION_ITEMS: readonly MissionItem[] = [
  { num: '01.', bodyKey: 'about_mission_01' },
  { num: '02.', bodyKey: 'about_mission_02' },
  { num: '03.', bodyKey: 'about_mission_03' },
];

interface OverviewCard {
  href: string;
  icon: LucideIcon;
  titleKey: TranslationKey;
  descKey: TranslationKey;
}

const OVERVIEW_CARDS: readonly OverviewCard[] = [
  {
    href: '/problems',
    icon: BookOpen,
    titleKey: 'about_overview_problems_title',
    descKey: 'about_overview_problems_desc',
  },
  {
    href: '/contests',
    icon: Timer,
    titleKey: 'about_overview_contests_title',
    descKey: 'about_overview_contests_desc',
  },
  {
    href: '/journal',
    icon: Newspaper,
    titleKey: 'about_overview_journal_title',
    descKey: 'about_overview_journal_desc',
  },
  {
    href: '/setter',
    icon: PenLine,
    titleKey: 'about_overview_setter_title',
    descKey: 'about_overview_setter_desc',
  },
];

export function AboutPageContent() {
  const { uiLang } = useAuth();
  const locale = uiLang === 'id' ? 'id' : 'en';

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-14 pt-6 sm:px-6 sm:pb-20 sm:pt-10">
      <div className="space-y-12 sm:space-y-16">
        {/* 1. Hero + At a Glance Card */}
        <section className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
              {t(locale, 'about_hero_eyebrow')}
            </p>
            <h1 className="mt-3 text-balance font-serif text-3xl font-semibold leading-[1.18] tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]">
              {t(locale, 'about_hero_headline')}
            </h1>
            <p className="mt-4 max-w-[62ch] text-[15px] leading-[1.7] text-[var(--text-muted)] sm:text-base">
              {t(locale, 'about_hero_intro')}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                href="/problems"
                className="inline-flex min-h-[42px] items-center justify-center rounded-sm bg-[#C89B3C] px-5 py-2.5 text-sm font-medium text-[#0C0F0D] transition-colors hover:bg-[#DDA84B]"
              >
                {t(locale, 'about_cta_primary')}
              </Link>
              <Link
                href="/guide"
                className="inline-flex min-h-[42px] items-center justify-center rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[#1F3B2C] dark:hover:border-[#C89B3C]"
              >
                {t(locale, 'about_cta_secondary')}
              </Link>
            </div>
          </div>

          <aside
            aria-label={t(locale, 'about_glance_heading')}
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5"
          >
            <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
              {t(locale, 'about_glance_heading')}
            </h2>
            <dl className="mt-4 divide-y divide-[var(--border-hairline)]">
              {GLANCE_ROWS.map((row) => (
                <div
                  key={row.labelKey}
                  className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
                >
                  <dt className="text-xs text-[var(--text-muted)]">
                    {t(locale, row.labelKey)}
                  </dt>
                  <dd className="text-right text-xs font-medium tabular-nums text-[var(--text-primary)]">
                    {t(locale, row.valueKey)}
                  </dd>
                </div>
              ))}
            </dl>
          </aside>
        </section>

        {/* 2. Vision, Open-Access Note & Mission */}
        <section className="grid grid-cols-1 gap-8 border-t border-[var(--border-hairline)] pt-12 lg:grid-cols-2 lg:gap-12">
          <div className="min-w-0 space-y-8">
            <div>
              <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
                {t(locale, 'about_vision_eyebrow')}
              </h2>
              <p className="mt-3 font-serif text-[17px] leading-[1.6] text-[var(--text-primary)] sm:text-lg">
                {t(locale, 'about_vision_body')}
              </p>
            </div>

            <div>
              <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
                {t(locale, 'about_noncommercial_eyebrow')}
              </h2>
              <p className="mt-3 text-sm leading-[1.7] text-[var(--text-muted)]">
                {t(locale, 'about_noncommercial_body')}
              </p>
            </div>
          </div>

          <div className="min-w-0">
            <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
              {t(locale, 'about_mission_eyebrow')}
            </h2>
            <ol className="mt-4 space-y-5">
              {MISSION_ITEMS.map((item) => (
                <li key={item.num} className="flex items-start gap-4">
                  <span className="w-7 shrink-0 font-mono text-sm font-semibold tabular-nums text-[#8C6514] dark:text-[#C89B3C]">
                    {item.num}
                  </span>
                  <p className="min-w-0 flex-1 text-sm leading-[1.7] text-[var(--text-primary)] sm:text-[15px]">
                    {t(locale, item.bodyKey)}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 3. Platform Overview Strip */}
        <section className="border-t border-[var(--border-hairline)] pt-12">
          <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
            {t(locale, 'about_overview_eyebrow')}
          </h2>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {OVERVIEW_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.href}
                  href={card.href}
                  className="group flex flex-col justify-between gap-3 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 transition-colors hover:border-[#1F3B2C] dark:hover:border-[#C89B3C]"
                >
                  <div>
                    <Icon
                      className="h-4 w-4 text-[#1F3B2C] transition-colors group-hover:text-[#8C6514] dark:text-[#C89B3C] dark:group-hover:text-[#DDA84B]"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    <h3 className="mt-3 font-serif text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                      {t(locale, card.titleKey)}
                    </h3>
                    <p className="mt-2 text-[13px] leading-[1.6] text-[var(--text-muted)]">
                      {t(locale, card.descKey)}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* 4. Creators Section */}
        <section className="border-t border-[var(--border-hairline)] pt-12">
          <h2 className="font-sans text-xs font-medium uppercase tracking-[0.12em] text-[#8C6514] dark:text-[#C89B3C]">
            {t(locale, 'about_creators_eyebrow')}
          </h2>
          <p className="mt-2.5 text-sm text-[var(--text-muted)]">
            {t(locale, 'about_creators_intro')}
          </p>
          <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ABOUT_CREATORS.map((creator) => {
              const inner = (
                <>
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--surface-recessed)] font-mono text-xs font-semibold tracking-wide text-[#1F3B2C] dark:text-[#C89B3C]"
                  >
                    {creator.initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] font-medium leading-snug text-[var(--text-primary)]">
                      {creator.name}
                    </p>
                    {creator.role && (
                      <p className="mt-0.5 break-words text-xs text-[var(--text-muted)]">
                        {creator.role[locale]}
                      </p>
                    )}
                  </div>
                </>
              );

              if (creator.profileSlug) {
                const profileHref = creator.profileSlug.startsWith('/')
                  ? creator.profileSlug
                  : `/u/${creator.profileSlug}`;
                return (
                  <li key={creator.name} className="min-w-0">
                    <Link
                      href={profileHref}
                      className="flex min-w-0 items-center gap-3.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 transition-colors hover:border-[#1F3B2C] dark:hover:border-[#C89B3C]"
                    >
                      {inner}
                    </Link>
                  </li>
                );
              }

              return (
                <li key={creator.name} className="min-w-0">
                  <div className="flex min-w-0 items-center gap-3.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4">
                    {inner}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* 5. Connect With Us & Legal Footer Row */}
        <section className="border-t border-[var(--border-hairline)] pt-12">
          <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 sm:p-8">
            <h2 className="font-serif text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              {t(locale, 'about_connect_heading')}
            </h2>
            <p className="mt-2 max-w-[60ch] text-sm leading-[1.65] text-[var(--text-muted)]">
              {t(locale, 'about_connect_intro')}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {SITE_CONFIG.socials.map((item) => {
                const isExternal = item.id !== 'email';
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    target={isExternal ? '_blank' : undefined}
                    rel={isExternal ? 'noopener noreferrer' : undefined}
                    className="inline-flex min-h-[42px] max-w-full flex-wrap items-center gap-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[#1F3B2C] dark:hover:border-[#C89B3C]"
                  >
                    <SocialIcon
                      platform={item.id}
                      className="h-4 w-4 shrink-0 text-[#1F3B2C] dark:text-[#C89B3C]"
                    />
                    <span>{item.name}</span>
                    <span className="break-all font-mono text-xs text-[var(--text-muted)]">
                      {item.handle}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>

          <nav
            aria-label={locale === 'id' ? 'Tautan hukum' : 'Legal links'}
            className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-muted)]"
          >
            <Link
              href="/privacy"
              className="transition-colors hover:text-[var(--text-primary)] hover:underline"
            >
              {t(locale, 'about_legal_privacy')}
            </Link>
            <Link
              href="/terms"
              className="transition-colors hover:text-[var(--text-primary)] hover:underline"
            >
              {t(locale, 'about_legal_terms')}
            </Link>
          </nav>
        </section>
      </div>
    </main>
  );
}
