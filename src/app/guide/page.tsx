'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { getKompleks1234Options, getSebabAkibatOptions } from '@/lib/osn-formats';
import { Container } from '@/components/ui/Primitives';

interface GuideSection {
  id: string;
  labelId: string;
  labelEn: string;
}

const SECTIONS: GuideSection[] = [
  { id: 'overview', labelId: 'Ringkasan', labelEn: 'Overview' },
  { id: 'sources', labelId: 'Sumber Soal & Moderasi', labelEn: 'Sources & Moderation' },
  { id: 'formats', labelId: 'Format Soal', labelEn: 'Question Formats' },
  { id: 'contests', labelId: 'Kontes & Tab-Lock', labelEn: 'Contests & Tab-Lock' },
  { id: 'ratings', labelId: 'Rating & Kesulitan', labelEn: 'Ratings & Difficulty' },
  { id: 'tools', labelId: 'Alat Pengerjaan & Ulasan', labelEn: 'Solver Tools & Review' },
  { id: 'writing', labelId: 'Menulis Soal', labelEn: 'Writing Problems' },
  { id: 'daily', labelId: 'Peak Trillion', labelEn: 'Peak Trillion' },
  { id: 'glossary', labelId: 'Glosarium', labelEn: 'Quick Glossary' },
];

const STAKES_ROWS = [
  {
    scenarioId: 'Soal setara (1200 vs 1200)',
    scenarioEn: 'Equal problem (1200 vs 1200)',
    win: '+10',
    loss: '-10',
  },
  {
    scenarioId: 'Soal lebih sulit (1200 vs 1600)',
    scenarioEn: 'Harder problem (1200 vs 1600)',
    win: '+16',
    loss: '-4',
  },
  {
    scenarioId: 'Soal lebih mudah (1200 vs 800)',
    scenarioEn: 'Easier problem (1200 vs 800)',
    win: '+7',
    loss: '-13',
  },
];

const GLOSSARY_ENTRIES = [
  {
    term: 'PKO / PKC',
    defId: 'PKO adalah soal resmi dari admin yang mengubah Rating Kompetitif. PKC adalah soal komunitas buatan anggota yang mengubah Casual Elo.',
    defEn: 'PKO marks curated Official problems that affect Competitive Rating. PKC marks member-written Community problems that affect Casual Elo.',
  },
  {
    term: 'Competitive vs. Casual',
    defId: 'Dua jalur rating terpisah: Kompetitif untuk soal resmi dan kontes, sedangkan Casual untuk soal komunitas dan Peak Trillion.',
    defEn: 'Two separate tracks: Competitive covers Official problems and Contests, while Casual covers Community problems and Peak Trillion.',
  },
  {
    term: 'Provisional',
    defId: 'Sepuluh percobaan berating pertama pada suatu jalur, dengan penyesuaian poin lebih cepat (K=30) agar rating segera mendekati kemampuan asli.',
    defEn: 'Your first 10 rated attempts on a track, when rating changes move faster (K=30) to calibrate your level quickly.',
  },
  {
    term: 'First-Attempt Rated',
    defId: 'Hanya kiriman pertama pada sebuah soal yang mengubah rating. Percobaan berikutnya bersifat latihan tanpa pengaruh rating.',
    defEn: 'Only your first submission on a problem affects your rating. Any retry afterward is unrated practice.',
  },
  {
    term: 'Mistake Notebook',
    defId: 'Daftar otomatis di tab Ulasan yang mengumpulkan soal dengan Percobaan #1 salah agar bisa dipelajari ulang.',
    defEn: 'An automatic queue under the Review tab collecting problems missed on Attempt #1 so you can re-practice them.',
  },
  {
    term: 'Too Clever',
    defId: 'Tingkat bernilai +15 ($15M) di Peak Trillion untuk jawaban yang terasa jarang, tetapi sebenarnya sering dipilih pemain lain.',
    defEn: 'The +15 ($15M) tier in Peak Trillion for answers that seem obscure, yet many players guess anyway.',
  },
  {
    term: 'Deep Cut / One in a Trillion',
    defId: 'Dua tingkat kelangkaan tertinggi di Peak Trillion: Deep Cut (+85) untuk pilihan spesialis atau historis, dan One in a Trillion (+100) untuk satu-satunya jawaban paling langka pada setiap ronde.',
    defEn: 'The two highest rarity tiers in Peak Trillion: Deep Cut (+85) for niche or historical picks, and One in a Trillion (+100) for the single rarest answer in each round.',
  },
];

const SEBAB_OPTIONS = getSebabAkibatOptions();
const KOMPLEKS_OPTIONS = getKompleks1234Options();

export default function GuidePage() {
  const { uiLang } = useAuth();
  const [activeId, setActiveId] = useState<string>('overview');

  useEffect(() => {
    const ids = SECTIONS.map((s) => s.id);
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0 || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: '-15% 0px -70% 0px', threshold: 0 }
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <Container className="py-8 sm:py-10">
      {/* Minimalist Page Header */}
      <header className="max-w-3xl border-b border-line pb-6">
        <p className="eyebrow text-gold">
          {pick(uiLang, 'Panduan', 'Guide')}
        </p>
        <h1 className="mt-1.5 font-serif text-3xl font-medium tracking-tight text-fg sm:text-4xl">
          {pick(uiLang, 'Cara Kerja Peakconomics', 'How Peakconomics Works')}
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-muted">
          {pick(
            uiLang,
            'Ringkasan singkat mengenai format soal, kontes berwaktu, sistem rating, alat pengerjaan, penulisan soal, dan permainan harian.',
            'A plain reference to question formats, timed contests, ratings, study tools, problem authoring, and the daily game.'
          )}
        </p>
      </header>

      {/* Mobile Compact Horizontal Jump Bar */}
      <nav
        aria-label={pick(uiLang, 'Navigasi panduan', 'Guide sections')}
        className="mt-4 flex gap-4 overflow-x-auto border-b border-line pb-3 text-xs lg:hidden"
      >
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={() => setActiveId(s.id)}
            className={`whitespace-nowrap font-medium transition-colors ${
              activeId === s.id ? 'text-gold' : 'text-muted hover:text-fg'
            }`}
          >
            {uiLang === 'id' ? s.labelId : s.labelEn}
          </a>
        ))}
      </nav>

      {/* Clean 2-Column Layout: Slim Sticky Left TOC + Spacious Reading Column */}
      <div className="mt-8 flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-14">
        <aside className="hidden lg:block lg:w-[200px] lg:shrink-0">
          <nav
            aria-label={pick(uiLang, 'Daftar isi', 'Table of contents')}
            className="sticky top-[calc(var(--navbar-height)+16px)] z-20 space-y-1 border-l border-line"
          >
            {SECTIONS.map((s) => {
              const isActive = activeId === s.id;
              return (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  onClick={() => setActiveId(s.id)}
                  className={`-ml-[1px] block border-l py-1.5 pl-4 text-xs transition-colors ${
                    isActive
                      ? 'border-gold font-semibold text-fg'
                      : 'border-transparent text-muted hover:border-line-strong hover:text-fg'
                  }`}
                >
                  {uiLang === 'id' ? s.labelId : s.labelEn}
                </a>
              );
            })}
          </nav>
        </aside>

        <article className="min-w-0 max-w-2xl flex-1 space-y-12 text-sm leading-relaxed text-muted">
          {/* 1. OVERVIEW */}
          <section id="overview" className="scroll-mt-24 space-y-4">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '1. Ringkasan', '1. Overview')}
            </h2>
            <p>
              {pick(
                uiLang,
                'Peakconomics adalah platform pemecahan masalah ekonomi dwibahasa untuk pelajar, mahasiswa, dan peserta kompetisi seperti OSN atau IEO. Setelah masuk dengan akun Google, ada tiga aktivitas utama yang bisa kamu lakukan:',
                'Peakconomics is a bilingual economics problem-solving platform for students, self-learners, and competitors preparing for events such as OSN or IEO. Once signed in with Google, there are three main things you can do:'
              )}
            </p>
            <ul className="list-disc space-y-2 pl-5 text-fg/90">
              <li>
                {pick(
                  uiLang,
                  'Mengerjakan arsip soal Ekonomi resmi dan komunitas dengan penilaian otomatis serta pembahasan lengkap.',
                  'Practice official and community economics archive problems with instant grading and full editorials.'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Memainkan Peak Trillion setiap hari: 7 ronde singkat untuk melatih keluasan istilah dan konsep ekonomi.',
                  'Play the daily Peak Trillion run: 7 quick rounds testing breadth of economics terms and concepts.'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Menulis dan menerbitkan soal buatanmu sendiri melalui Setter Studio untuk latihan bersama.',
                  'Write and publish your own community problems through Setter Studio for other students to solve.'
                )}
              </li>
            </ul>
          </section>

          {/* 2. PROBLEM SOURCES & COMMUNITY MODERATION */}
          <section id="sources" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '2. Sumber Soal & Moderasi Komunitas', '2. Problem Sources & Community Moderation')}
            </h2>
            <div className="space-y-3">
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Soal Resmi (PKO):', 'Official (PKO):')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Soal terkurasi oleh admin dengan standar analitis yang teruji. Mengerjakan soal PKO pada percobaan pertama memengaruhi Rating Kompetitif.',
                  'Curated exam problems managed by admins with tested analytical rigor. Your first attempt affects your Competitive Rating.'
                )}
              </p>
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Soal Komunitas (PKC):', 'Community (PKC):')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Soal yang ditulis oleh pengguna dan langsung terbit tanpa antrean peninjauan. Mengerjakan soal PKC pada percobaan pertama memengaruhi Casual Elo.',
                  'Written by members and published immediately without a review queue. Your first attempt affects your Casual Elo.'
                )}
              </p>
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Like & Dislike:', 'Likes & Dislikes:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Anggota dapat memberi like pada soal yang baik atau dislike pada soal yang keliru atau ambigu (penulis tidak bisa memberi suara pada soal sendiri). Soal Komunitas yang menerima lebih dari 15 dislike akan dihapus secara otomatis.',
                  'Members can like well-written problems or dislike flawed ones (authors cannot vote on their own). Any Community problem that receives more than 15 dislikes is removed automatically.'
                )}
              </p>
            </div>
          </section>

          {/* 3. QUESTION FORMATS */}
          <section id="formats" className="scroll-mt-24 space-y-5 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '3. Format Soal', '3. Question Formats')}
            </h2>
            <p>
              {pick(
                uiLang,
                'Soal di Peakconomics disusun dalam dua kategori utama: pilihan objektif (MCQ) dan uraian (Essay).',
                'Problems on Peakconomics are organized under two main categories: objective multiple-choice (MCQ) and structured Essay.'
              )}
            </p>

            <ul className="space-y-2.5">
              <li>
                <strong className="font-semibold text-fg">Pilihan Ganda:</strong>{' '}
                {pick(
                  uiLang,
                  'Soal pilihan tunggal klasik dengan opsi A sampai F.',
                  'Standard single-choice questions with options A through F.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">Sebab-Akibat:</strong>{' '}
                {pick(
                  uiLang,
                  'Terdiri dari satu Pernyataan dan satu Alasan yang dipisahkan kata SEBAB. Jawaban menggunakan pilihan baku A sampai E.',
                  'Presents a Statement and a Reason separated by BECAUSE, graded against standard A through E choices.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">Kompleks 1-2-3-4:</strong>{' '}
                {pick(
                  uiLang,
                  'Memuat empat pernyataan bernomor (1) sampai (4), lalu kamu memilih kombinasi yang benar pada opsi A sampai E.',
                  'Lists four numbered statements (1) through (4), with standard A through E combination choices.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">Kompleks Benar-Salah:</strong>{' '}
                {pick(
                  uiLang,
                  'Tabel berisi 3 sampai 5 pernyataan. Kamu menandai Benar atau Salah pada setiap baris, dan seluruh baris harus tepat untuk mendapat nilai penuh.',
                  'A table of 3 to 5 statements. You mark True or False on each row, and all rows must match the key to score.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">Essay:</strong>{' '}
                {pick(
                  uiLang,
                  'Terdiri dari Analisis Kasus dan Kurva & Perhitungan. Jawaban dinilai dengan rubrik resmi melalui audit mandiri atau ulasan sejawat.',
                  'Includes Case Analysis and Curves & Derivation. Responses are evaluated using an official marking rubric via self-audit or peer review.'
                )}
              </li>
            </ul>

            {/* Compact A-E Cheat Sheet Table */}
            <div className="space-y-2 pt-2">
              <div className="eyebrow text-fg">
                {pick(uiLang, 'Ringkasan Pilihan Baku A sampai E', 'Standard A to E Quick Reference')}
              </div>
              <div className="overflow-x-auto border-y border-line">
                <table className="tbl text-xs">
                  <thead>
                    <tr>
                      <th className="w-10">{pick(uiLang, 'Opsi', 'Opt')}</th>
                      <th>Sebab-Akibat</th>
                      <th>Kompleks 1-2-3-4</th>
                    </tr>
                  </thead>
                  <tbody>
                    {SEBAB_OPTIONS.map((sebabOpt, idx) => {
                      const kOpt = KOMPLEKS_OPTIONS[idx];
                      return (
                        <tr key={sebabOpt.id}>
                          <td className="mono font-semibold text-gold">{sebabOpt.id}</td>
                          <td className="text-fg/90">
                            {uiLang === 'id' ? sebabOpt.labelId : sebabOpt.labelEn}
                          </td>
                          <td className="text-fg/90">
                            {kOpt ? (uiLang === 'id' ? kOpt.labelId : kOpt.labelEn) : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* 3B. CONTESTS & TAB-LOCK */}
          <section id="contests" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, 'Kontes Berwaktu & Mode Tab-Lock', 'Timed Contests & Tab-Lock Mode')}
            </h2>
            <ul className="space-y-2.5">
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Serentak (Synchronized):', 'Synchronized:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Semua peserta mulai dan selesai pada waktu yang sama mengikuti jam server.',
                  'All participants start and end together on a single shared server clock.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Jendela Terbuka (Open Window):', 'Open Window:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Peserta dapat memulai kapan saja selama jendela terbuka. Timer pribadi berjalan saat tombol Mulai Ujian ditekan dan tetap berlanjut meskipun halaman dimuat ulang.',
                  'Participants can enter anytime while the window is open. Your personal timer starts when you click Start Exam and persists across refreshes.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Mode Fokus Tab-Lock:', 'Tab-Lock Focus Mode:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Ketika diaktifkan, ujian berjalan dalam layar penuh dan mencatat keluar layar penuh atau perpindahan tab. Mencapai batas pelanggaran akan mengumpulkan jawaban secara otomatis.',
                  'When enabled, exams run in fullscreen and log fullscreen exits or tab switches. Reaching the violation limit automatically submits your attempt.'
                )}
              </li>
            </ul>
          </section>

          {/* 4. RATINGS & DIFFICULTY */}
          <section id="ratings" className="scroll-mt-24 space-y-5 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '4. Rating & Kesulitan', '4. Ratings & Difficulty')}
            </h2>

            <div className="space-y-3">
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Rating Kompetitif vs. Casual Elo:', 'Competitive Rating vs. Casual Elo:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Keduanya dimulai dari 1200 dan dicatat terpisah. Rating Kompetitif berubah dari Soal Resmi (PKO) dan Kontes. Casual Elo berubah dari Soal Komunitas (PKC) dan aktivitas Peak Trillion.',
                  'Both tracks start at 1200 and are tracked separately. Competitive Rating updates from Official problems (PKO) and Contests. Casual Elo updates from Community problems (PKC) and Peak Trillion.'
                )}
              </p>
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Aturan Percobaan Pertama:', 'First Attempt Rule:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Hanya Percobaan #1 yang mengubah rating. Setelah percobaan pertama terkirim, pembahasan resmi langsung terbuka dan percobaan ulang tidak lagi memengaruhi rating.',
                  'Only Attempt #1 changes your rating. Once your first attempt is submitted, the official editorial unlocks immediately and any further retries are unrated practice.'
                )}
              </p>
            </div>

            {/* 3-Row Balanced Stakes Table */}
            <div className="space-y-2">
              <div className="eyebrow text-fg">
                {pick(uiLang, 'Contoh Perubahan Poin (Standar K=20)', 'Example Rating Changes (Standard K=20)')}
              </div>
              <div className="overflow-x-auto border-y border-line">
                <table className="tbl text-xs">
                  <thead>
                    <tr>
                      <th>{pick(uiLang, 'Perbandingan Rating', 'Matchup')}</th>
                      <th className="text-right">{pick(uiLang, 'Benar', 'Correct')}</th>
                      <th className="text-right">{pick(uiLang, 'Salah', 'Wrong')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STAKES_ROWS.map((row) => (
                      <tr key={row.scenarioEn}>
                        <td className="text-fg">
                          {uiLang === 'id' ? row.scenarioId : row.scenarioEn}
                        </td>
                        <td className="mono tabular-nums text-right font-semibold text-ac">
                          {row.win}
                        </td>
                        <td className="mono tabular-nums text-right font-semibold text-wa">
                          {row.loss}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-subtle">
                {pick(
                  uiLang,
                  'Selama 10 percobaan berating pertama pada suatu jalur (status Provisional), perubahan poin diperbesar (K=30) agar rating lebih cepat sesuai dengan levelmu.',
                  'During your first 10 rated attempts on a track (Provisional), rating adjustments are slightly larger (K=30) so your rating settles faster.'
                )}
              </p>
            </div>

            <div className="space-y-2.5">
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Kalibrasi Kesulitan Otomatis:', 'Auto-Calibrating Difficulty:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Rating setiap soal ikut bergeser secara perlahan berdasarkan rasio keberhasilan nyata dari seluruh peserta.',
                  'Each problem rating shifts gradually over time based on real solve rates across all rated first attempts.'
                )}
              </p>
              <p>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Grafik Riwayat Rating:', 'Rating Chart:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Halaman profil setiap pengguna menampilkan grafik perjalanan Rating Kompetitif dan Casual Elo dari waktu ke waktu.',
                  'Every user profile displays an interactive history chart for both Competitive Rating and Casual Elo over time.'
                )}
              </p>
            </div>
          </section>

          {/* 5. SOLVER TOOLS & REVIEW */}
          <section id="tools" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '5. Alat Pengerjaan & Ulasan', '5. Solver Tools & Review')}
            </h2>
            <ul className="space-y-2.5">
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Coret Opsi (Strike-Through):', 'Strike-Through Elimination:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Klik ikon coret atau klik kanan pada opsi MCQ untuk menandai pilihan yang ingin dieliminasi tanpa memilihnya.',
                  'Click the strike icon or right-click any MCQ option to cross it out without selecting it.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Pintasan Keyboard:', 'Keyboard Shortcuts:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Tekan tombol A sampai F atau 1 sampai 6 untuk memilih opsi, lalu tekan Enter untuk mengirim jawaban.',
                  'Press A through F or 1 through 6 to choose an option, then press Enter to submit.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Mode Layar Penuh:', 'Full-Screen Focus Mode:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Buka tampilan layar penuh dengan pilihan tata letak Bagi Dua, Soal saja, atau Jawaban saja. Tekan Esc untuk keluar.',
                  'Expand into a distraction-free overlay with Split, Statement, or Answer views. Press Esc to exit.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Coretan & Kalkulator:', 'Scratchpad & Calculator:')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Tersedia di bilah atas halaman soal untuk catatan hitung cepat tanpa berpindah tab.',
                  'Open directly from the problem toolbar for quick calculations and notes without leaving the page.'
                )}
              </li>
              <li>
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Tab Ulasan (Mistake Notebook & Bookmark):', 'Review Tab (Mistake Notebook & Bookmarks):')}
                </strong>{' '}
                {pick(
                  uiLang,
                  'Di halaman Soal, tab Ulasan otomatis mencatat setiap soal yang salah pada Percobaan #1 di Mistake Notebook, berdampingan dengan daftar Bookmark yang kamu simpan sendiri.',
                  'Under Problems, the Review tab automatically tracks every Attempt #1 miss in your Mistake Notebook alongside problems you bookmark manually.'
                )}
              </li>
            </ul>
          </section>

          {/* 6. WRITING PROBLEMS */}
          <section id="writing" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '6. Menulis Soal (Setter Studio)', '6. Writing Problems (Setter Studio)')}
            </h2>
            <p>
              {pick(
                uiLang,
                'Siapa saja yang sudah masuk dapat menulis soal di ',
                'Any signed-in member can author problems in '
              )}
              <Link href="/setter" className="text-gold underline-offset-4 hover:underline">
                Setter Studio
              </Link>
              {pick(uiLang, '.', '.')}
            </p>
            <ol className="list-decimal space-y-2 pl-5 text-fg/90">
              <li>
                {pick(
                  uiLang,
                  'Pilih kategori MCQ atau Essay, lalu pilih format soal yang sesuai (Pilihan Ganda, Sebab-Akibat, Kompleks 1-2-3-4, Kompleks Benar-Salah, Analisis Kasus, atau Kurva & Perhitungan).',
                  'Choose MCQ or Essay, then pick the matching question format (Pilihan Ganda, Sebab-Akibat, Kompleks 1-2-3-4, Kompleks Benar-Salah, Analisis Kasus, or Kurva & Perhitungan).'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Tulis soal dan pembahasan dengan teks biasa tanpa perlu hafal sintaks LaTeX. Gunakan toolbar visual untuk menyisipkan tabel, matriks payoff 2x2, gambar, dan 8 jenis diagram kurva ekonomi.',
                  'Write statements and editorials in plain text without needing to write LaTeX manually. Use the visual toolbar to insert tables, 2x2 payoff matrices, images, and any of the 8 interactive economics diagrams.'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Periksa hasil tampilannya pada panel Pratinjau di sisi kanan, lalu simpan sebagai Draf atau klik Terbitkan Soal untuk langsung menayangkannya di Soal Komunitas.',
                  'Check the live preview column on the right, then save as a Draft or click Publish Problem to publish immediately to Community Problems.'
                )}
              </li>
            </ol>
          </section>

          {/* 7. PEAK TRILLION (/daily) */}
          <section id="daily" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '7. Peak Trillion (/daily)', '7. Peak Trillion (/daily)')}
            </h2>
            <p>
              {pick(
                uiLang,
                'Peak Trillion adalah permainan harian berdurasi singkat yang dapat diakses di ',
                'Peak Trillion is a daily economics word game available at '
              )}
              <Link href="/daily" className="text-gold underline-offset-4 hover:underline">
                /daily
              </Link>
              {pick(uiLang, ':', ':')}
            </p>
            <ul className="list-disc space-y-2 pl-5 text-fg/90">
              <li>
                {pick(
                  uiLang,
                  'Terdapat 7 ronde setiap hari dalam satu topik ekonomi besar (seperti Mikroekonomi, Makroekonomi, Keuangan, Moneter, atau Internasional).',
                  'Each day features 7 rounds around one broad economics topic (such as Microeconomics, Macroeconomics, Finance, Monetary, or International).'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Setiap ronde berdurasi 25 detik. Jawaban yang belum cocok tidak menghentikan ronde sehingga kamu bisa terus mencoba selama waktu masih ada.',
                  'Each round gives you 25 seconds. Unrecognized answers do not lock you out, so you can keep trying while time remains.'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Jawaban diterima dalam Bahasa Indonesia maupun English, dengan koreksi salah ketik ringan secara otomatis di server.',
                  'Answers are accepted in both English and Indonesian, with automatic server-side typo correction.'
                )}
              </li>
              <li>
                {pick(
                  uiLang,
                  'Skor ditentukan oleh kelangkaan jawaban valid menggunakan tujuh label standar dalam bahasa Inggris: Miss (+0), Common (+10), Too Clever (+15), Uncommon (+30), Rare (+60), Deep Cut (+85), dan One in a Trillion (+100). Setiap ronde hanya memiliki satu jawaban One in a Trillion (+100). Daftar lengkap seluruh jawaban valid terbuka setelah Ronde 7 selesai.',
                  'Scoring depends on how rare your valid answer is across seven standard tiers: Miss (+0), Common (+10), Too Clever (+15), Uncommon (+30), Rare (+60), Deep Cut (+85), and One in a Trillion (+100). Each round has strictly one One in a Trillion (+100) answer. The full searchable list of valid answers unlocks after Round 7.'
                )}
              </li>
            </ul>
          </section>

          {/* 8. QUICK GLOSSARY */}
          <section id="glossary" className="scroll-mt-24 space-y-4 border-t border-line pt-10">
            <h2 className="font-serif text-2xl font-medium text-fg">
              {pick(uiLang, '8. Glosarium Singkat', '8. Quick Glossary')}
            </h2>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-5 border-t border-line pt-5 sm:grid-cols-2">
              {GLOSSARY_ENTRIES.map((item) => (
                <div key={item.term} className="border-b border-line/60 pb-4">
                  <dt className="mono text-xs font-semibold text-fg">{item.term}</dt>
                  <dd className="mt-1 text-xs leading-relaxed text-muted">
                    {uiLang === 'id' ? item.defId : item.defEn}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </article>
      </div>
    </Container>
  );
}
