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

type SectionId = 'propose' | 'codes' | 'difficulty' | 'ranking';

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
      labelId: 'Sistem Peringkat & Elo',
      labelEn: 'Ranking & Elo System',
    },
  ];

  return (
    <div>
      {/* Editorial Header */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-7">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gold">
            <BookOpen className="h-4 w-4" />
            <span>{pick(uiLang, 'Dokumentasi Platform', 'Platform Documentation')}</span>
          </div>
          <h1 className="mt-2 font-serif text-2xl font-bold text-fg">
            {pick(uiLang, 'Panduan Peakconomics', 'Peakconomics Guide')}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted">
            {pick(
              uiLang,
              'Panduan ringkas mengenai alur pembuatan soal, arti kode soal Resmi vs Komunitas, skala kesulitan OSN/IEO, serta sistem peringkat Elo.',
              'Concise reference covering problem authoring, Official vs. Community problem codes, OSN/IEO difficulty scales, and the Elo ranking system.'
            )}
          </p>

          {/* Quick-Jump Tabs */}
          <div className="mt-5 flex flex-wrap gap-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => jumpTo(item.id)}
                className="btn-ghost text-xs"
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
                        'Setelah disetujui Reviewer/Admin, soal langsung muncul pada tab Soal Komunitas di Arsip Soal dan dapat digunakan pada latihan maupun Arena.',
                        'Once approved by a Reviewer/Admin, your problem goes live in the Community Problems tab and becomes available for practice and Arena matches.'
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
                        'Akun baru berstatus Unrated hingga menyelesaikan kontes berating pertama (titik awal 1200).',
                        'New accounts start Unrated and enter the Elo scale at 1200 upon completing their first rated contest.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <div className="text-xs text-muted">
                      {pick(uiLang, 'Kontes Formal', 'Formal Contests')}
                    </div>
                    <div className="mono mt-1 text-sm font-bold text-fg">
                      {pick(uiLang, 'Peringkat Relatif', 'Relative Standing')}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Mengungguli peserta berating lebih tinggi memberi kenaikan Elo lebih besar; penalti waktu menentukan tie-breaker.',
                        'Outperforming higher-rated peers yields larger rating gains; solve time and wrong-attempt penalties break ties.'
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/40 p-3.5">
                    <div className="text-xs text-muted">
                      {pick(uiLang, 'Arena Multipemain', 'Multiplayer Arena')}
                    </div>
                    <div className="mono mt-1 text-sm font-bold text-fg">Lockout & Speed Race</div>
                    <p className="mt-1 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Pertandingan real-time melatih kecepatan akurasi melawan lawan seimbang dengan kalkulasi delta Elo berbasis K-factor.',
                        'Real-time Lockout and Speed Race matches sharpen speed and accuracy using K-factor Elo deltas against room opponents.'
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
                                  tier.hasGrandmasterRing ? 'ring-1 ring-link' : ''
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
      </Container>
    </div>
  );
}
