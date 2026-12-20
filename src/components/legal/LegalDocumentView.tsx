'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { LEGAL_CONFIG } from '@/lib/legal-config';
import type { UiLanguage } from '@/lib/types';

export interface LegalSection {
  id: string;
  headingEn: string;
  headingId: string;
  paragraphsEn: string[];
  paragraphsId: string[];
  bulletsEn?: string[];
  bulletsId?: string[];
}

interface LegalDocumentViewProps {
  docType: 'privacy' | 'terms';
  titleEn: string;
  titleId: string;
  subtitleEn: string;
  subtitleId: string;
  sections: LegalSection[];
}

export function LegalDocumentView({
  docType,
  titleEn,
  titleId,
  subtitleEn,
  subtitleId,
  sections,
}: LegalDocumentViewProps) {
  const { uiLang, setUiLang } = useAuth();
  // Render static SSR HTML in English for OAuth verification crawlers, then honor user's uiLang preference on client.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  const lang: UiLanguage = hydrated ? (uiLang === 'id' ? 'id' : 'en') : 'en';

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-8 sm:px-6 md:pt-10">
      {/* Document Header */}
      <header className="border-b border-line pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="eyebrow">
              {LEGAL_CONFIG.platformName} · {lang === 'id' ? 'Dokumen Hukum' : 'Legal'}
            </p>
            <h1 className="font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
              {lang === 'id' ? titleId : titleEn}
            </h1>
            <p className="mono text-xs text-muted">
              {lang === 'id'
                ? `Terakhir diperbarui: ${LEGAL_CONFIG.lastUpdatedId}`
                : `Last updated: ${LEGAL_CONFIG.lastUpdatedEn}`}
            </p>
          </div>

          {/* One-Click Bilingual ID | EN Switcher */}
          <div
            role="group"
            aria-label={lang === 'id' ? 'Pilih bahasa dokumen' : 'Select document language'}
            className="inline-flex shrink-0 rounded-[2px] border border-line bg-panel text-xs"
          >
            <button
              type="button"
              onClick={() => setUiLang('id')}
              aria-pressed={lang === 'id'}
              className={`min-h-[36px] px-3 py-1 font-semibold transition-colors ${
                lang === 'id'
                  ? 'bg-panel-alt text-gold'
                  : 'text-muted hover:text-fg'
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setUiLang('en')}
              aria-pressed={lang === 'en'}
              className={`min-h-[36px] border-l border-line px-3 py-1 font-semibold transition-colors ${
                lang === 'en'
                  ? 'bg-panel-alt text-gold'
                  : 'text-muted hover:text-fg'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-muted">
          {lang === 'id' ? subtitleId : subtitleEn}
        </p>
      </header>

      {/* Numbered Sections */}
      <div className="divide-y divide-line">
        {sections.map((section, idx) => {
          const heading = lang === 'id' ? section.headingId : section.headingEn;
          const paragraphs = lang === 'id' ? section.paragraphsId : section.paragraphsEn;
          const bullets = lang === 'id' ? section.bulletsId : section.bulletsEn;

          return (
            <section
              key={section.id}
              id={section.id}
              className="space-y-3 py-6"
            >
              <h2 className="font-serif text-lg font-medium text-fg sm:text-xl">
                <span className="mono mr-2 text-sm text-gold">{idx + 1}.</span>
                {heading}
              </h2>

              <div className="space-y-2.5 text-sm leading-relaxed text-fg/90">
                {paragraphs.map((p, pIdx) => (
                  <p key={pIdx}>{p}</p>
                ))}
              </div>

              {bullets && bullets.length > 0 && (
                <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-fg/90">
                  {bullets.map((b, bIdx) => (
                    <li key={bIdx}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {/* Contact & Cross-Document Footer Strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-line-strong pt-6 text-xs text-muted">
        <div>
          {lang === 'id' ? 'Pertanyaan atau permintaan data:' : 'Questions or data requests:'}{' '}
          <a
            href={`mailto:${LEGAL_CONFIG.contactEmail}`}
            className="mono font-medium text-gold hover:underline"
          >
            {LEGAL_CONFIG.contactEmail}
          </a>
        </div>
        <div className="flex items-center gap-4">
          {docType === 'privacy' ? (
            <Link href="/terms" className="font-medium text-fg hover:text-gold hover:underline">
              {lang === 'id' ? 'Baca Ketentuan Layanan' : 'Read Terms of Service'}
            </Link>
          ) : (
            <Link href="/privacy" className="font-medium text-fg hover:text-gold hover:underline">
              {lang === 'id' ? 'Baca Kebijakan Privasi' : 'Read Privacy Policy'}
            </Link>
          )}
          <Link href="/" className="text-muted hover:text-gold hover:underline">
            {lang === 'id' ? 'Kembali ke Beranda' : 'Back to Home'}
          </Link>
        </div>
      </div>
    </div>
  );
}
