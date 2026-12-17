'use client';

import React from 'react';
import Link from 'next/link';
import { Compass, ExternalLink, Target } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { SITE_CONFIG } from '@/lib/site-config';
import { Container, Panel } from '@/components/ui/Primitives';
import { SocialIcon } from '@/components/layout/Footer';

export default function AboutPage() {
  const { uiLang } = useAuth();

  return (
    <div>
      {/* Editorial Header */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-9 sm:px-6">
          <div className="max-w-3xl">
            <p className="eyebrow text-gold">
              {pick(uiLang, 'Tentang Peakconomics', 'About Peakconomics')}
            </p>
            <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-fg sm:text-4xl">
              {pick(
                uiLang,
                'Ruang Terbuka untuk Melatih Pemecahan Masalah Ekonomi',
                'An Open Platform Built for Economics Problem Solving'
              )}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              {pick(
                uiLang,
                'Peakconomics adalah platform pemecahan masalah ekonomi dwibahasa (ID / EN) yang menggabungkan arsip soal terstruktur, kontes berjangka waktu, dan permainan harian Peak Trillion. Platform ini terbuka bagi pelajar, mahasiswa, pengajar, serta peserta kompetisi ekonomi seperti OSN atau IEO yang ingin mengasah penalaran analitis dan kuantitatif.',
                'Peakconomics is a bilingual (ID / EN) economics problem-solving platform combining a structured problem archive, timed contests, and the daily Peak Trillion game. It is built for students, educators, self-learners, and competitors preparing for events such as OSN or IEO who want sharp analytical and quantitative practice.'
              )}
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <Link href="/problems" className="btn-gold">
                {pick(uiLang, 'Jelajahi Arsip Soal', 'Explore Problem Archive')}
              </Link>
              <Link href="/guide" className="btn-ghost">
                {pick(uiLang, 'Baca Panduan Platform', 'Read the Guide')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Container className="space-y-8">
        {/* Visi & Misi */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <Panel
            title={
              <span className="inline-flex items-center gap-2">
                <Compass className="h-4 w-4 text-gold" strokeWidth={1.5} />
                <span>{pick(uiLang, 'Visi Kami', 'Our Vision')}</span>
              </span>
            }
          >
            <div className="py-4 text-sm leading-relaxed text-fg">
              <p>
                {pick(
                  uiLang,
                  'Menjadikan latihan pemecahan masalah ekonomi yang mendalam, terukur, dan terbuka dapat diakses oleh siapa saja, tanpa batasan lokasi maupun latar belakang sekolah.',
                  'To make rigorous, structured economics problem solving openly accessible to learners everywhere, regardless of location or school resources.'
                )}
              </p>
            </div>
          </Panel>

          <Panel
            title={
              <span className="inline-flex items-center gap-2">
                <Target className="h-4 w-4 text-gold" strokeWidth={1.5} />
                <span>{pick(uiLang, 'Misi Kami', 'Our Mission')}</span>
              </span>
            }
          >
            <ul className="space-y-2.5 py-4 text-sm leading-relaxed text-fg">
              <li className="flex items-start gap-2.5">
                <span className="mono mt-0.5 text-xs font-semibold text-gold">01.</span>
                <span>
                  {pick(
                    uiLang,
                    'Menyediakan arsip soal resmi dan komunitas yang dilengkapi pembahasan jelas, model matematis, serta diagram ekonomi interaktif.',
                    'Curate official and community economics problems backed by clear derivations, mathematical intuition, and interactive economics diagrams.'
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mono mt-0.5 text-xs font-semibold text-gold">02.</span>
                <span>
                  {pick(
                    uiLang,
                    'Menghadirkan penilaian server yang adil, sistem rating terkalibrasi, serta ruang kontes berwaktu dengan pengawasan fokus yang rapi.',
                    'Provide fair server-side grading, calibrated difficulty ratings, and clean timed contests with focus mode.'
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mono mt-0.5 text-xs font-semibold text-gold">03.</span>
                <span>
                  {pick(
                    uiLang,
                    'Mendorong kolaborasi pelajar dan pendidik melalui Setter Studio terbuka, tantangan harian Peak Trillion, dan diskusi pembahasan.',
                    'Encourage collaborative learning among students and educators through an open Setter Studio, Peak Trillion daily runs, and shared editorial discussions.'
                  )}
                </span>
              </li>
            </ul>
          </Panel>
        </section>

        {/* Connect With Us */}
        <section className="space-y-3 border-t border-line pt-6">
          <div>
            <h2 className="font-serif text-lg font-medium text-fg">
              {pick(uiLang, 'Terhubung dengan Kami', 'Connect With Us')}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {pick(
                uiLang,
                'Ikuti kanal resmi Peakconomics untuk jadwal kontes, diskusi soal, dan kolaborasi.',
                'Follow official Peakconomics channels for contest schedules, problem discussions, and collaborations.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {SITE_CONFIG.socials.map((item) => (
              <a
                key={item.id}
                href={item.href}
                target={item.id === 'email' ? undefined : '_blank'}
                rel={item.id === 'email' ? undefined : 'noopener noreferrer'}
                className="card group flex flex-col justify-between p-4 transition-colors hover:border-gold/70"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] border border-line bg-panel-alt text-gold">
                      <SocialIcon platform={item.id} className="h-4 w-4" />
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-muted transition-colors group-hover:text-gold" />
                  </div>
                  <h3 className="mt-3 font-serif text-sm font-medium text-fg">{item.name}</h3>
                  <div className="mono mt-0.5 text-xs text-gold">{item.handle}</div>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    {uiLang === 'id' ? item.descriptionId : item.descriptionEn}
                  </p>
                </div>
              </a>
            ))}
          </div>
        </section>
      </Container>
    </div>
  );
}
