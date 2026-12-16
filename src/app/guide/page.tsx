'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Award,
  BookOpen,
  ChevronDown,
  Code2,
  FileEdit,
  Gauge,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { RATING_TIERS } from '@/lib/rating';
import { Container, Panel } from '@/components/ui/Primitives';

type SectionId = 'propose' | 'codes' | 'difficulty' | 'ranking' | 'fairplay';

const DIFFICULTY_TABLE = [
  {
    range: '800 – 1199',
    level: 'OSN-K',
    nameId: 'Tingkat Kabupaten / Kota',
    nameEn: 'District Level (OSN-K)',
    descId: 'Konsep fundamental mikro-makro, elastisitas dasar, literasi keuangan, dan persamaan akuntansi.',
    descEn: 'Core micro/macro fundamentals, basic elasticity, financial literacy, and accounting equation.',
    colorClass: 'text-[#5C6656] dark:text-[#9CA695]',
  },
  {
    range: '1200 – 1599',
    level: 'OSN-P',
    nameId: 'Tingkat Provinsi',
    nameEn: 'Provincial Level (OSN-P)',
    descId: 'Struktur pasar, pengganda fiskal, jurnal penyesuaian & perusahaan dagang, serta kesejahteraan pasar.',
    descEn: 'Market structures, fiscal multipliers, adjusting & merchandising journals, and market welfare.',
    colorClass: 'text-[#35623B] dark:text-[#6EAD79]',
  },
  {
    range: '1600 – 1999',
    level: 'OSN-N',
    nameId: 'Tingkat Nasional',
    nameEn: 'National Level (OSN-N)',
    descId: 'Optimasi multivariabel, keseimbangan IS-LM, akuntansi obligasi, perdagangan internasional, dan esai kebijakan.',
    descEn: 'Multivariable optimization, IS-LM equilibrium, bond accounting, trade theory, and policy essays.',
    colorClass: 'text-[#2F7D46] dark:text-[#4EA866]',
  },
  {
    range: '2000+',
    level: 'IEO',
    nameId: 'Pelatnas & International Economics Olympiad',
    nameEn: 'National Camp & International Economics Olympiad',
    descId: 'Teori permainan & oligopoli asimetris, tarif/kuota lanjutan, keuangan hijau, dan studi kasus analitis IEO.',
    descEn: 'Game theory & asymmetric oligopoly, advanced trade welfare, green finance, and IEO analytical cases.',
    colorClass: 'text-[#B57F20] dark:text-[#DDA84B]',
  },
];

export default function GuidePage() {
  const { uiLang, theme } = useAuth();
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    propose: true,
    codes: true,
    difficulty: true,
    ranking: true,
    fairplay: true,
  });

  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const jumpTo = (id: SectionId) => {
    setOpenSections((prev) => ({ ...prev, [id]: true }));
    const el = document.getElementById(`guide-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const navItems: { id: SectionId; icon: React.ReactNode; labelId: string; labelEn: string }[] = [
    {
      id: 'propose',
      icon: <FileEdit className="h-4 w-4" />,
      labelId: 'Cara Mengusulkan Soal',
      labelEn: 'How to Propose Problems',
    },
    {
      id: 'codes',
      icon: <Code2 className="h-4 w-4" />,
      labelId: 'Penjelasan Kode Soal',
      labelEn: 'Problem Codes Explained',
    },
    {
      id: 'difficulty',
      icon: <Gauge className="h-4 w-4" />,
      labelId: 'Rating Kesulitan Soal',
      labelEn: 'Difficulty Ratings',
    },
    {
      id: 'ranking',
      icon: <Award className="h-4 w-4" />,
      labelId: 'Sistem Peringkat & Dual Elo',
      labelEn: 'Dual Rating & Elo System',
    },
    {
      id: 'fairplay',
      icon: <ShieldCheck className="h-4 w-4" />,
      labelId: 'Aturan Fair Play & Anti-Cheat',
      labelEn: 'Fair Play & Anti-Cheat Rules',
    },
  ];

  return (
    <div>
      {/* Editorial Header */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-gold">
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{pick(uiLang, 'Dokumentasi Platform', 'Platform Documentation')}</span>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-fg sm:text-4xl">
            {pick(uiLang, 'Panduan Peakconomics', 'Peakconomics Guide')}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            {pick(
              uiLang,
              'Panduan ringkas mengenai alur pembuatan soal, arti kode soal Resmi vs Komunitas, skala kesulitan OSN/IEO, serta sistem peringkat Elo.',
              'Concise reference covering problem authoring, Official vs. Community problem codes, OSN/IEO difficulty scales, and the Elo ranking system.'
            )}
          </p>

          {/* Quick-Jump Underline Controls */}
          <div className="mt-6 flex flex-wrap gap-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => jumpTo(item.id)}
                className="btn-ghost"
              >
                {item.icon}
                <span>{uiLang === 'id' ? item.labelId : item.labelEn}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <Container className="space-y-5">
        {/* 1. How to Propose Problems */}
        <section id="guide-propose" className="scroll-mt-20">
          <Panel
            title={
              <button
                type="button"
                onClick={() => toggleSection('propose')}
                className="flex w-full items-center gap-2 text-left"
              >
                <FileEdit className="h-4 w-4 text-link" />
                <span>{pick(uiLang, '1. Cara Mengusulkan Soal (Studio Setter)', '1. How to Propose Problems (Setter Studio)')}</span>
              </button>
            }
            right={
              <button
                type="button"
                onClick={() => toggleSection('propose')}
                className="text-muted hover:text-fg"
                aria-label="Toggle section"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${openSections.propose ? 'rotate-180' : ''}`}
                />
              </button>
            }
          >
            {openSections.propose && (
              <div className="space-y-4 p-5 text-sm leading-relaxed text-fg">
                <p className="text-muted">
                  {pick(
                    uiLang,
                    'Setiap pengguna yang telah masuk dengan Google dapat berkontribusi menulis soal OSN Ekonomi melalui Studio Setter.',
                    'Any signed-in user can author original OSN Economics problems through Setter Studio.'
                  )}
                </p>

                {/* Lifecycle steps */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-md border border-line bg-panel-alt/50 p-3.5">
                    <div className="mono text-xs font-bold text-link">STEP 1 · DRAFT</div>
                    <h3 className="mt-1 font-serif text-sm font-bold">
                      {pick(uiLang, 'Susun Draf & Kunci Jawaban', 'Author Draft & Answer Key')}
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Buka Studio Setter, pilih format (MCQ, NUMERIC, JOURNAL, atau ESSAY), lengkapi pernyataan soal dalam Bahasa Indonesia dan/atau English, lalu simpan sebagai Draf.',
                        'Open Setter Studio, choose a format (MCQ, NUMERIC, JOURNAL, or ESSAY), write Indonesian and/or English statements, configure the answer key, and save as Draft.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/50 p-3.5">
                    <div className="mono text-xs font-bold text-pr">STEP 2 · IN REVIEW</div>
                    <h3 className="mt-1 font-serif text-sm font-bold">
                      {pick(uiLang, 'Ajukan untuk Tinjauan', 'Submit for Review')}
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Pastikan Pembahasan Resmi sudah terisi lengkap dan kunci jawaban valid (jurnal seimbang, opsi MCQ ditandai). Reviewer akan menguji coba soal Anda di mode preview.',
                        'Ensure the Official Editorial is complete and the answer key passes validation (balanced journal lines, MCQ key selected). Reviewers test-solve your draft in preview mode.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/50 p-3.5">
                    <div className="mono text-xs font-bold text-ac">STEP 3 · PUBLISHED</div>
                    <h3 className="mt-1 font-serif text-sm font-bold">
                      {pick(uiLang, 'Terbit ke Arsip Soal', 'Published to Archive')}
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Setelah disetujui Reviewer/Admin, soal langsung muncul pada tab Soal Komunitas di Arsip Soal dan siap dikerjakan untuk latihan maupun Casual Elo.',
                        'Once approved by a Reviewer/Admin, your problem goes live in the Community Problems tab and becomes available for practice and Casual Elo.'
                      )}
                    </p>
                  </div>
                </div>

                {/* Markdown + LaTeX Tips */}
                <div className="rounded-md border border-line bg-panel-alt/40 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-link">
                    {pick(uiLang, 'Tips Formatting Markdown & $LaTeX$', 'Markdown & $LaTeX$ Formatting Tips')}
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                    <div>
                      <div className="font-semibold text-fg">
                        {pick(uiLang, 'Rumus Sebaris (Inline Math)', 'Inline Math')}
                      </div>
                      <pre className="mono mt-1 rounded border border-line bg-panel px-2.5 py-1.5 text-muted">
                        {'$Q_d = 120 - 2P$ dan $|E_d| = 1.25$'}
                      </pre>
                    </div>
                    <div>
                      <div className="font-semibold text-fg">
                        {pick(uiLang, 'Rumus Blok (Display Math)', 'Display Block Math')}
                      </div>
                      <pre className="mono mt-1 rounded border border-line bg-panel px-2.5 py-1.5 text-muted">
                        {'$$\\text{DWL} = \\frac{1}{2}(P_c - P_p)(Q_0 - Q_1)$$'}
                      </pre>
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-muted">
                    {pick(
                      uiLang,
                      'Syarat Pembahasan Resmi: Sertakan langkah penurunan matematis atau intuisi ekonomi secara jelas agar peserta yang gagal (WA) dapat belajar mandiri.',
                      'Editorial Requirement: Always include step-by-step mathematical derivations or economic intuition so solvers can learn effectively after attempting the problem.'
                    )}
                  </p>
                </div>

                <div>
                  <Link href="/setter" className="btn text-xs">
                    {pick(uiLang, 'Buka Studio Setter', 'Open Setter Studio')}
                  </Link>
                </div>
              </div>
            )}
          </Panel>
        </section>

        {/* 2. Problem Codes Explained */}
        <section id="guide-codes" className="scroll-mt-20">
          <Panel
            title={
              <button
                type="button"
                onClick={() => toggleSection('codes')}
                className="flex w-full items-center gap-2 text-left"
              >
                <Code2 className="h-4 w-4 text-link" />
                <span>{pick(uiLang, '2. Penjelasan Kode Soal', '2. Problem Codes Explained')}</span>
              </button>
            }
            right={
              <button
                type="button"
                onClick={() => toggleSection('codes')}
                className="text-muted hover:text-fg"
                aria-label="Toggle section"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${openSections.codes ? 'rotate-180' : ''}`}
                />
              </button>
            }
          >
            {openSections.codes && (
              <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
                <div className="rounded-md border border-ac/30 bg-ac/5 p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-ac" />
                    <span className="mono text-sm font-bold text-ac">PKO-XXXX</span>
                    <span className="rounded bg-ac/15 px-2 py-0.5 text-[11px] font-semibold text-ac">
                      {pick(uiLang, 'Soal Resmi', 'Official')}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Prefix PKO (Peakconomics Official) menandakan soal yang dikurasi, diverifikasi, dan diterbitkan langsung oleh tim Administrator Peakconomics. Hanya Admin yang dapat membuat atau menetapkan soal berstatus Official.',
                      'The PKO (Peakconomics Official) prefix marks problems curated, verified, and published directly by Peakconomics Administrators. Only Admins can create or promote Official problems.'
                    )}
                  </p>
                </div>

                <div className="rounded-md border border-line bg-panel-alt/40 p-4">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-link" />
                    <span className="mono text-sm font-bold text-link">PKC-XXXX</span>
                    <span className="rounded bg-panel-alt px-2 py-0.5 text-[11px] font-semibold text-muted">
                      {pick(uiLang, 'Soal Komunitas', 'Community')}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Prefix PKC (Peakconomics Community) menandakan soal kontribusi dari Problem Setter dan anggota komunitas yang telah lolos proses review. Tersedia pada tab Soal Komunitas di halaman Arsip Soal.',
                      'The PKC (Peakconomics Community) prefix identifies problems contributed by community setters that passed peer/moderator review. Browse them under the Community Problems tab.'
                    )}
                  </p>
                </div>
              </div>
            )}
          </Panel>
        </section>

        {/* 3. Difficulty Ratings */}
        <section id="guide-difficulty" className="scroll-mt-20">
          <Panel
            title={
              <button
                type="button"
                onClick={() => toggleSection('difficulty')}
                className="flex w-full items-center gap-2 text-left"
              >
                <Gauge className="h-4 w-4 text-link" />
                <span>{pick(uiLang, '3. Skala Rating Kesulitan Soal', '3. Difficulty Ratings')}</span>
              </button>
            }
            right={
              <button
                type="button"
                onClick={() => toggleSection('difficulty')}
                className="text-muted hover:text-fg"
                aria-label="Toggle section"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${openSections.difficulty ? 'rotate-180' : ''}`}
                />
              </button>
            }
          >
            {openSections.difficulty && (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{pick(uiLang, 'Rentang Rating', 'Rating Range')}</th>
                      <th>{pick(uiLang, 'Tingkat', 'Level')}</th>
                      <th>{pick(uiLang, 'Cakupan Kompetisi & Karakteristik', 'Competition Scope & Characteristics')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DIFFICULTY_TABLE.map((row) => (
                      <tr key={row.level}>
                        <td className={`mono whitespace-nowrap font-bold ${row.colorClass}`}>
                          {row.range}
                        </td>
                        <td className="mono whitespace-nowrap font-bold text-fg">{row.level}</td>
                        <td>
                          <div className="text-xs font-semibold text-fg">
                            {uiLang === 'id' ? row.nameId : row.nameEn}
                          </div>
                          <div className="mt-0.5 text-xs text-muted">
                            {uiLang === 'id' ? row.descId : row.descEn}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </section>

        {/* 4. Ranking & Elo System */}
        <section id="guide-ranking" className="scroll-mt-20">
          <Panel
            title={
              <button
                type="button"
                onClick={() => toggleSection('ranking')}
                className="flex w-full items-center gap-2 text-left"
              >
                <Award className="h-4 w-4 text-link" />
                <span>{pick(uiLang, '4. Sistem Peringkat & Rating Elo', '4. Ranking & Elo System')}</span>
              </button>
            }
            right={
              <button
                type="button"
                onClick={() => toggleSection('ranking')}
                className="text-muted hover:text-fg"
                aria-label="Toggle section"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${openSections.ranking ? 'rotate-180' : ''}`}
                />
              </button>
            }
          >
            {openSections.ranking && (
              <div className="space-y-4 p-5 text-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <div className="text-xs text-muted">
                      {pick(uiLang, 'Rating Awal Terkalibrasi', 'Starting Rated Baseline')}
                    </div>
                    <div className="mono mt-1 text-xl font-bold text-link">1200</div>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Akun baru mulai dari titik awal 1200 (lantai minimum 100) dengan dua jalur terpisah: Rating Kompetitif dan Casual Elo.',
                        'Accounts start at 1200 (minimum floor 100) across two independent tracks: Competitive Rating and Casual Elo.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-gold/35 bg-gold/5 p-3.5">
                    <div className="text-xs font-semibold text-gold">
                      {pick(uiLang, 'Rating Kompetitif', 'Competitive Rating')}
                    </div>
                    <div className="mono mt-1 text-sm font-bold text-fg">
                      {pick(
                        uiLang,
                        'Kontes (K=32) & Soal Resmi (K=20 · Provisional K=30)',
                        'Contests (K=32) & Official (K=20 · Provisional K=30)'
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Diperbarui oleh Kontes Formal (sebaran 400) dan percobaan pertama Soal Resmi (sebaran seimbang 600, ekspektasi dijepit [0,20–0,65]). 10 percobaan berating pertama mendapat Provisional Boost K=30 agar kalibrasi lebih cepat.',
                        'Updated by Formal Contests (400-spread) and 1st-attempt Official Problems (balanced 600-spread, expected score clamped to [0.20–0.65]). Your first 10 rated attempts receive a Provisional Boost (K=30) for faster calibration.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <div className="text-xs text-muted">
                      Casual Elo
                    </div>
                    <div className="mono mt-1 text-sm font-bold text-fg">
                      {pick(
                        uiLang,
                        'Soal Komunitas Terbit (K=20 · Provisional K=30)',
                        'Published Community Problems (K=20 · Provisional K=30)'
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Diperbarui oleh percobaan pertama Soal Komunitas terbit (PKC) dengan kurva seimbang yang sama (+10/−10 pada rating setara, +7/−13 pada soal lebih mudah, +16/−4 pada soal lebih sulit). Terpisah penuh dari Rating Kompetitif.',
                        'Updated by 1st-attempt published Community Problems (PKC) using the same balanced stakes (+10/−10 at equal rating, +7/−13 on easier problems, +16/−4 on harder problems). Strictly separate from Competitive Rating.'
                      )}
                    </p>
                  </div>
                </div>

                {/* Balanced Stakes & Auto-Calibrating Difficulty Note */}
                <div className="grid grid-cols-1 gap-3 border-t border-line pt-4 text-xs sm:grid-cols-2">
                  <div className="border-l-2 border-gold bg-panel/50 px-3.5 py-2.5">
                    <div className="font-semibold text-fg">
                      {pick(uiLang, 'Taruhan Seimbang per Soal (K=20)', 'Balanced Single-Problem Stakes (K=20)')}
                    </div>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Setara (1200 vs 1200): +10 / −10 · Lebih sulit (1200 vs 1600): +16 / −4 · Lebih mudah (1200 vs 800): +7 / −13. Tidak ada lagi penalti ekstrem +1 / −15.',
                        'Equal (1200 vs 1200): +10 / −10 · Harder (1200 vs 1600): +16 / −4 · Easier (1200 vs 800): +7 / −13. Eliminates punishing +1 / −15 swings.'
                      )}
                    </p>
                  </div>
                  <div className="border-l-2 border-ac bg-panel/50 px-3.5 py-2.5">
                    <div className="font-semibold text-fg">
                      {pick(uiLang, 'Kalibrasi Otomatis Kesulitan Soal', 'Auto-Calibrating Problem Difficulty')}
                    </div>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Setiap percobaan berating ke-1 ikut mengkalibrasi rating soal secara otomatis di server (K=8 untuk 15 percobaan awal, lalu K=4 stabil, rentang 600–2600).',
                        'Each rated Attempt #1 automatically calibrates the problem difficulty server-side (K=8 for the first 15 rated attempts, then stable K=4, clamped to 600–2600).'
                      )}
                    </p>
                  </div>
                </div>

                {/* Rank Titles & Colors */}
                <div className="overflow-x-auto rounded-md border border-line">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>{pick(uiLang, 'Gelar Peringkat', 'Rank Title')}</th>
                        <th>{pick(uiLang, 'Badge', 'Badge')}</th>
                        <th className="text-right">{pick(uiLang, 'Ambang Rating', 'Rating Threshold')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {RATING_TIERS.map((tier) => {
                        const color = theme === 'dark' ? tier.darkHex : tier.lightHex;
                        const bg = theme === 'dark' ? tier.badgeBgDark : tier.badgeBgLight;
                        return (
                          <tr key={tier.id}>
                            <td className="font-semibold" style={{ color }}>
                              {uiLang === 'id' ? tier.nameId : tier.nameEn}
                            </td>
                            <td>
                              <span
                                className={`mono rounded px-2 py-0.5 text-xs font-bold ${
                                  tier.hasGrandmasterRing ? 'ring-1 ring-gold' : ''
                                }`}
                                style={{ backgroundColor: bg, color }}
                              >
                                {tier.shortLabel}
                              </span>
                            </td>
                            <td className="mono text-right text-xs text-muted">
                              {tier.maxRating !== null
                                ? `${tier.minRating} – ${tier.maxRating}`
                                : `${tier.minRating}+`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Panel>
        </section>

        {/* Section 5: Fair Play & Anti-Cheat Rules */}
        <section id="guide-fairplay" className="scroll-mt-20">
          <Panel
            title={
              <button
                type="button"
                onClick={() => toggleSection('fairplay')}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-gold" />
                  <span>
                    {pick(
                      uiLang,
                      '5. Aturan Fair Play, Percobaan Pertama & Anti-Cheat',
                      '5. Fair Play, First-Attempt Rule & Anti-Cheat'
                    )}
                  </span>
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition-transform ${
                    openSections.fairplay ? 'rotate-180' : ''
                  }`}
                />
              </button>
            }
          >
            {openSections.fairplay && (
              <div className="space-y-3 p-5 text-xs leading-relaxed text-fg">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <h3 className="font-serif text-sm font-bold text-gold">
                      {pick(uiLang, 'Aturan Percobaan Pertama (First-Attempt Rated)', 'First-Attempt Rated Rule')}
                    </h3>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Hanya percobaan ke-1 pada tiap soal yang memengaruhi Elo (+Δ jika benar, −Δ jika salah, minimal ±1 agar tidak ada tebakan tanpa risiko). Percobaan ke-2 dan seterusnya berstatus Mode Latihan (tidak berating), sehingga Anda tetap bebas belajar tanpa bisa memulihkan poin secara gratis.',
                        'Only Attempt #1 on each problem moves your Elo (+Δ if correct, −Δ if wrong, minimum ±1 so guessing carries real stakes). Attempt #2+ switches to Unrated Practice so you can keep learning without farming back lost rating.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <h3 className="font-serif text-sm font-bold text-fg">
                      {pick(uiLang, 'Kunci Pembahasan & Anti-Spam Server', 'Server-Gated Editorials & Cooldown')}
                    </h3>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Kunci jawaban dan Pembahasan Resmi dikunci di sisi database dan baru terbuka setelah minimal 1 percobaan terkirim. Setiap akun memiliki jeda 5 detik antar pengiriman dan penulis soal tidak mendapatkan poin atau skor Radar dari soal buatannya sendiri (Pratinjau Penulis).',
                        'Answer keys and Official Editorials are locked at the database layer and unlock only after submitting at least 1 attempt. Submissions enforce a 5-second cooldown, and authoring your own problem enters Unrated Author Preview (excluded from Elo and Mastery Radar).'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <h3 className="font-serif text-sm font-bold text-fg">
                      {pick(uiLang, 'Anti-Kolusi Komunitas & Peak Trillion', 'Community Anti-Collusion & Peak Trillion')}
                    </h3>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Maksimal 3 Soal Komunitas berating dari penulis yang sama per 24 jam. Pada trivia harian Peak Trillion, bank jawaban dikunci di server, timer 25 detik diverifikasi di sisi server, dan setiap akun dibatasi 1 sesi berperingkat per hari.',
                        'At most 3 rated Community problems from the same author per 24 hours. In Peak Trillion daily trivia, answer banks remain server-locked, the 25-second round clock is verified server-side, and each account gets 1 scored daily run per day.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <h3 className="font-serif text-sm font-bold text-fg">
                      {pick(uiLang, 'Kualifikasi Sekolah/Provinsi & Jeda 30 Hari', 'Regional Qualification & 30-Day Lock')}
                    </h3>
                    <p className="mt-1 text-muted">
                      {pick(
                        uiLang,
                        'Akun baru harus menyelesaikan minimal 5 percobaan pertama Soal Resmi atau 1 Kontes Resmi untuk masuk klasemen Sekolah/Provinsi. Setelah diisi pertama kali, perubahan sekolah atau provinsi memiliki masa jeda 30 hari di level database.',
                        'Accounts require at least 5 rated Official problems or 1 Formal Contest to qualify for School & Province leaderboards. After initial setup, changing your school or province enforces a 30-day database cooldown.'
                      )}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </Panel>
        </section>
      </Container>
    </div>
  );
}
