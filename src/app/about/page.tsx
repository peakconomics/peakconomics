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
        <div className="mx-auto max-w-6xl px-4 py-8">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-gold">
              {pick(uiLang, 'Tentang Peakconomics', 'About Peakconomics')}
            </p>
            <h1 className="mt-2 font-serif text-2xl font-bold text-fg sm:text-3xl">
              {pick(
                uiLang,
                'Membangun Ekosistem Kompetitif Olimpiade Ekonomi yang Terbuka dan Terukur',
                'Building an Open, Rigorous Competitive Ecosystem for Economics Olympiad Students'
              )}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              {pick(
                uiLang,
                'Peakconomics adalah platform latihan, kontes berjangka waktu, dan trivia harian Peak Trillion dwibahasa (ID / EN) yang dirancang khusus untuk pelajar OSN Ekonomi (OSN-K, OSN-P, OSN-N, Pelatnas) hingga International Economics Olympiad (IEO). Terinspirasi dari ketajaman arsip pemrograman kompetitif seperti TLX dan Codeforces, kami membawa standar rigor kuantitatif, akuntansi terstruktur, dan komunitas kolaboratif ke dunia ekonomi.',
                'Peakconomics is a bilingual (ID / EN) problem archive, timed contest platform, and Peak Trillion daily trivia hub built specifically for Indonesian OSN Economics (OSN-K, OSN-P, OSN-N, Pelatnas) and International Economics Olympiad (IEO) students. Inspired by the analytical clarity of competitive programming platforms like TLX and Codeforces, we bring deterministic quantitative grading, structured accounting drills, and community peer review to economics.'
              )}
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Link href="/problems" className="btn text-xs">
                {pick(uiLang, 'Jelajahi Arsip Soal', 'Explore Problem Archive')}
              </Link>
              <Link href="/guide" className="btn-ghost text-xs">
                {pick(uiLang, 'Baca Panduan Platform', 'Read the Guide')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Container className="space-y-8">
        {/* Dedicated Visi & Misi Cards */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <Panel
            title={
              <span className="inline-flex items-center gap-2">
                <Compass className="h-4 w-4 text-gold" />
                <span>{pick(uiLang, 'Visi Kami', 'Our Vision')}</span>
              </span>
            }
          >
            <div className="p-5 text-sm leading-relaxed text-fg">
              <p>
                {pick(
                  uiLang,
                  'Menjadi pusat pelatihan olimpiade ekonomi nomor satu di Indonesia dan Asia Tenggara yang mudah diakses oleh setiap pelajar dari berbagai daerah—menjembatani kesenjangan akses pembinaan berkualitas dari tingkat kabupaten (OSN-K) hingga panggung internasional (IEO).',
                  'To become the premier open-access economics olympiad training hub in Indonesia and Southeast Asia—bridging regional gaps in mentorship quality from district qualifiers (OSN-K) to the International Economics Olympiad (IEO) stage.'
                )}
              </p>
            </div>
          </Panel>

          <Panel
            title={
              <span className="inline-flex items-center gap-2">
                <Target className="h-4 w-4 text-gold" />
                <span>{pick(uiLang, 'Misi Kami', 'Our Mission')}</span>
              </span>
            }
          >
            <ul className="space-y-2.5 p-5 text-sm leading-relaxed text-fg">
              <li className="flex items-start gap-2">
                <span className="mono mt-0.5 text-xs font-bold text-link">01.</span>
                <span>
                  {pick(
                    uiLang,
                    'Menyediakan arsip soal terkurasi (Soal Resmi & Komunitas) lengkap dengan pembahasan matematis dan intuisi ekonomi yang mendalam.',
                    'Curate high-rigor Official and Community economics problems complete with transparent mathematical derivations and economic intuition.'
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mono mt-0.5 text-xs font-bold text-link">02.</span>
                <span>
                  {pick(
                    uiLang,
                    'Menghadirkan penilaian instan yang jujur untuk soal Pilihan Ganda, Numerik, dan Jurnal Akuntansi, serta audit rubrik untuk Studi Kasus Esai.',
                    'Deliver deterministic instant grading for MCQ, Numeric, and Accounting Journal problems alongside honest rubric self-audits and peer review for Essays.'
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mono mt-0.5 text-xs font-bold text-link">03.</span>
                <span>
                  {pick(
                    uiLang,
                    'Menumbuhkan budaya belajar kolaboratif lewat kontes simulasi berkala, tantangan harian Peak Trillion, dan Studio Setter terbuka bagi alumni serta pembina.',
                    'Foster a collaborative olympiad community through formal simulation contests, Peak Trillion daily challenges, and an open Setter Studio for alumni and mentors.'
                  )}
                </span>
              </li>
            </ul>
          </Panel>
        </section>

        {/* Connect With Us — Social Cards from site-config.ts */}
        <section className="space-y-3">
          <div>
            <h2 className="font-serif text-lg font-bold text-fg">
              {pick(uiLang, 'Terhubung dengan Kami', 'Connect With Us')}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {pick(
                uiLang,
                'Ikuti kanal resmi Peakconomics untuk pengumuman kontes, diskusi soal, dan kolaborasi sekolah.',
                'Follow official Peakconomics channels for contest announcements, problem discussions, and school collaborations.'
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
                className="card group flex flex-col justify-between p-4 transition-colors hover:border-link/70"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-panel-alt text-link">
                      <SocialIcon platform={item.id} className="h-4 w-4" />
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-muted transition-colors group-hover:text-link" />
                  </div>
                  <h3 className="mt-3 font-serif text-sm font-bold text-fg">{item.name}</h3>
                  <div className="mono mt-0.5 text-xs text-link">{item.handle}</div>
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
