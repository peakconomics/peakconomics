'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Award,
  BookOpen,
  Compass,
  FileEdit,
  Landmark,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { RATING_TIERS } from '@/lib/rating';
import { Container } from '@/components/ui/Primitives';

interface NavSection {
  id: string;
  num: string;
  labelId: string;
  labelEn: string;
}

const SECTIONS: NavSection[] = [
  { id: 'quick-start', num: '01', labelId: 'Mulai Cepat', labelEn: 'Quick Start' },
  { id: 'pko-pkc', num: '02', labelId: 'PKO vs. PKC & Moderasi', labelEn: 'Official vs. Community' },
  { id: 'ratings', num: '03', labelId: 'Cara Kerja Rating', labelEn: 'Ratings Explained Simply' },
  { id: 'solver-desk', num: '04', labelId: 'Meja Soal & Alat Belajar', labelEn: 'Solving & Study Tools' },
  { id: 'setter-studio', num: '05', labelId: 'Menulis Soal (Tanpa LaTeX)', labelEn: 'Writing Problems' },
  { id: 'peak-trillion', num: '06', labelId: 'Game Harian Peak Trillion', labelEn: 'Peak Trillion Daily Game' },
  { id: 'glossary', num: '07', labelId: 'Glosarium Singkat', labelEn: 'Plain-Language Glossary' },
];

const STAKES_EXAMPLES = [
  {
    scenarioId: 'Soal setara levelmu (1200 vs 1200)',
    scenarioEn: 'Same level as you (1200 vs 1200)',
    correct: '+10',
    wrong: '-10',
    noteId: 'Imbang — menang atau kalah bergerak sama besar.',
    noteEn: 'Even match — equal gain and loss.',
  },
  {
    scenarioId: 'Soal jauh lebih sulit (1200 vs 1600)',
    scenarioEn: 'Much harder problem (1200 vs 1600)',
    correct: '+16',
    wrong: '-4',
    noteId: 'Hadiah besar jika berhasil, penalti ringan jika meleset.',
    noteEn: 'Big upside if solved, gentle drop if missed.',
  },
  {
    scenarioId: 'Soal lebih mudah (1200 vs 800)',
    scenarioEn: 'Easier problem (1200 vs 800)',
    correct: '+7',
    wrong: '-13',
    noteId: 'Tetap seimbang — tidak ada lagi hukuman ekstrem +1 / -15.',
    noteEn: 'Still fair — never punishing +1 / -15 swings.',
  },
];

const TRILLION_TIERS = [
  { pts: '$0', labelId: 'Gagal (Miss)', labelEn: 'Miss', descId: 'Waktu habis atau jawaban tidak valid.', descEn: 'Time ran out or answer not recognized.' },
  { pts: '$10M', labelId: 'Receh', labelEn: 'Pocket Change', descId: 'Jawaban paling umum yang langsung terpikir semua orang.', descEn: 'The obvious top-of-mind answer almost everyone types.' },
  { pts: '$15M', labelId: 'Sok Pintar', labelEn: 'Too Clever', descId: 'Jebakan klasik — terasa langka, padahal sering dipilih.', descEn: 'Classic trap — feels clever, but lots of players guess it.' },
  { pts: '$30M', labelId: 'Buku Teks', labelEn: 'Textbook', descId: 'Jawaban standar materi olimpiade yang solid.', descEn: 'Solid standard syllabus answer.' },
  { pts: '$60M', labelId: 'Langka', labelEn: 'Blue Chip', descId: 'Jawaban kuat yang tidak terpikir oleh kebanyakan orang.', descEn: 'Uncommon pick showing strong economics range.' },
  { pts: '$85M', labelId: 'Edisi Khusus', labelEn: 'Deep Cut', descId: 'Pilihan tajam tingkat OSN Nasional / IEO.', descEn: 'Sharp, genuinely niche OSN-N / IEO level answer.' },
  { pts: '$100M', labelId: 'Satu dari Triliun', labelEn: 'One in a Trillion', descId: 'Jawaban valid yang sangat langka dan brilian.', descEn: 'Ultra-rare, brilliant valid answer.' },
];

const GLOSSARY_ITEMS = [
  {
    term: 'PKO / PKC',
    defId: 'PKO adalah Soal Resmi terkurasi admin (mengubah Rating Kompetitif); PKC adalah Soal Komunitas buatan pengguna yang langsung terbit (mengubah Casual Elo).',
    defEn: 'PKO marks admin-curated Official problems (Competitive Rating); PKC marks member-written Community problems published instantly (Casual Elo).',
  },
  {
    term: 'Elo Rating',
    defId: 'Skor angka (mulai dari 1200) yang naik saat kamu menjawab benar dan turun saat meleset, disesuaikan dengan tingkat kesulitan soal.',
    defEn: 'A skill number starting at 1200 that rises on correct answers and falls on misses, scaled to problem difficulty.',
  },
  {
    term: 'Competitive vs. Casual',
    defId: 'Dua skor terpisah: Rating Kompetitif untuk Soal Resmi & Kontes, sedangkan Casual Elo untuk latihan Soal Komunitas dan aktivitas santai.',
    defEn: 'Two separate tracks: Competitive Rating covers Official problems and Contests, while Casual Elo tracks Community problems.',
  },
  {
    term: 'Provisional',
    defId: 'Status pada 10 percobaan berating pertamamu di suatu jalur, saat perubahan poin diperbesar (K=30) agar levelmu cepat akurat.',
    defEn: 'Your first 10 rated attempts on a track, when rating swings are boosted (K=30) so you reach your true level quickly.',
  },
  {
    term: 'Auto-Calibration',
    defId: 'Penyesuaian otomatis rating kesulitan soal berdasarkan apakah peserta nyata lebih sering berhasil atau gagal menyelesaikannya.',
    defEn: 'Automatic difficulty adjustment that moves a problem rating up or down based on how real solvers perform on it.',
  },
  {
    term: 'First-Attempt Rated',
    defId: 'Hanya jawaban pertamamu pada sebuah soal yang mengubah rating; percobaan kedua dan seterusnya adalah latihan bebas tanpa risiko.',
    defEn: 'Only your very first submission on a problem changes your rating; any retries afterward are unrated practice.',
  },
  {
    term: 'Mistake Notebook',
    defId: 'Daftar otomatis di /problems → Ulasan yang mengumpulkan semua soal yang sempat salah pada percobaan pertama agar mudah diulang.',
    defEn: 'An automatic list under /problems → Review collecting every problem you missed on Attempt #1 so you can re-drill it.',
  },
  {
    term: 'Strike-Through',
    defId: 'Fitur mencoret opsi pilihan ganda yang menurutmu salah (klik tombol coret atau klik kanan) tanpa memilihnya.',
    defEn: 'A way to cross out MCQ choices you want to eliminate (click the strike button or right-click) without selecting them.',
  },
  {
    term: 'Payoff Matrix',
    defId: 'Tabel 2×2 Teori Permainan yang menampilkan imbalan (a, b) bagi dua pemain untuk setiap kombinasi strategi.',
    defEn: 'A 2×2 Game Theory table showing (a, b) outcomes for two players across every pair of strategies.',
  },
  {
    term: 'Vault / Rarity Tier',
    defId: 'Nilai brankas di Peak Trillion (maksimal $700M dalam 7 ronde) yang ditentukan oleh seberapa langka jawaban validmu.',
    defEn: 'Your Peak Trillion score vault (up to $700M across 7 rounds) determined by how rare each valid answer is.',
  },
  {
    term: 'Too Clever (+15)',
    defId: 'Kategori jebakan di Peak Trillion untuk jawaban yang terasa pintar tapi ternyata menjadi pilihan favorit banyak pemain.',
    defEn: 'A playful Peak Trillion tier for answers that sound obscure but are actually everyone’s go-to "clever" pick.',
  },
  {
    term: 'Autocorrect',
    defId: 'Koreksi ejaan otomatis di server Peak Trillion untuk salah ketik ringan, sementara singkatan pendek seperti GDP dan GNP tetap harus persis.',
    defEn: 'Server-side typo forgiveness in Peak Trillion for minor spelling slips while keeping short acronyms like GDP vs. GNP exact.',
  },
];

export default function GuidePage() {
  const { uiLang, theme } = useAuth();

  return (
    <div>
      {/* Editorial Header */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-gold">
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{pick(uiLang, 'Panduan Pengguna', 'User Guide')}</span>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-fg sm:text-4xl">
            {pick(uiLang, 'Cara Kerja Peakconomics', 'How Peakconomics Works')}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            {pick(
              uiLang,
              'Penjelasan ringkas dan jelas tentang setiap fitur, skor, tombol, dan permainan di Peakconomics — tanpa istilah rumit.',
              'A clear, plain-language walkthrough of every feature, score, study tool, and daily game on Peakconomics — zero jargon.'
            )}
          </p>
        </div>
      </section>

      <Container className="py-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Sticky Editorial Index ("On This Page") */}
          <aside className="lg:col-span-3">
            <nav
              aria-label={pick(uiLang, 'Daftar isi panduan', 'On this page')}
              className="border-b border-line pb-5 lg:sticky lg:top-20 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6"
            >
              <div className="eyebrow mb-3 text-gold">
                {pick(uiLang, 'Di Halaman Ini', 'On This Page')}
              </div>
              <ul className="space-y-1.5 text-xs">
                {SECTIONS.map((s) => (
                  <li key={s.id}>
                    <a
                      href={`#${s.id}`}
                      className="group flex items-baseline gap-2.5 py-1 text-muted transition-colors hover:text-fg"
                    >
                      <span className="mono text-[10px] text-subtle group-hover:text-gold">
                        {s.num}
                      </span>
                      <span className="font-medium">
                        {uiLang === 'id' ? s.labelId : s.labelEn}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          {/* Main Editorial Guide Column */}
          <div className="space-y-12 lg:col-span-9">
            {/* 01. QUICK START */}
            <section id="quick-start" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">01 · {pick(uiLang, 'Mulai Cepat', 'Quick Start')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Apa Itu Peakconomics?', 'What Peakconomics Is')}
                </h2>
              </div>
              <p className="text-sm leading-relaxed text-muted">
                {pick(
                  uiLang,
                  'Peakconomics adalah tempat latihan olimpiade ekonomi (OSN-K, OSN-P, OSN-N, hingga IEO) dalam Bahasa Indonesia dan Inggris. Kamu bisa langsung mulai dalam tiga langkah sederhana:',
                  'Peakconomics is a bilingual training hub for economics olympiads (OSN-K, OSN-P, OSN-N, and IEO). Everything revolves around three simple habits:'
                )}
              </p>

              <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-3">
                <div className="space-y-1.5 border-l-2 border-gold pl-3.5">
                  <div className="mono text-[11px] font-semibold uppercase tracking-wider text-gold">
                    {pick(uiLang, 'Langkah 1', 'Step 1')}
                  </div>
                  <h3 className="font-serif text-base font-medium text-fg">
                    {pick(uiLang, 'Kerjakan Soal Arsip', 'Solve Archive Problems')}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Buka menu Soal untuk mengerjakan soal pilihan ganda, angka, jurnal akuntansi, atau studi kasus dan langsung baca pembahasan resminya.',
                      'Open Problems to practice multiple choice, numeric, accounting journal, or case problems and unlock official explanations right after attempting.'
                    )}
                  </p>
                  <Link href="/problems" className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-gold hover:underline">
                    <span>{pick(uiLang, 'Buka Arsip Soal', 'Browse Problems')}</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                <div className="space-y-1.5 border-l-2 border-line-strong pl-3.5">
                  <div className="mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Langkah 2', 'Step 2')}
                  </div>
                  <h3 className="font-serif text-base font-medium text-fg">
                    {pick(uiLang, 'Main Peak Trillion', 'Play Peak Trillion')}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Luangkan 3 menit setiap hari di tantangan 7 ronde Peak Trillion. Cari jawaban ekonomi yang valid sekaligus langka untuk mengisi brankasmu.',
                      'Spend 3 minutes a day on the 7-round Peak Trillion challenge. Find valid, uncommon economics answers to grow your daily streak and vault.'
                    )}
                  </p>
                  <Link href="/daily" className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-gold hover:underline">
                    <span>{pick(uiLang, 'Main Edisi Hari Ini', "Play Today's Edition")}</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                <div className="space-y-1.5 border-l-2 border-line-strong pl-3.5">
                  <div className="mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Langkah 3', 'Step 3')}
                  </div>
                  <h3 className="font-serif text-base font-medium text-fg">
                    {pick(uiLang, 'Tulis Soal Komunitas', 'Write Your Own Problems')}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Punya ide soal bagus? Tulis di Studio Setter memakai tombol visual (tanpa coding) dan terbitkan langsung ke Soal Komunitas.',
                      'Have a great question idea? Draft it in Setter Studio with click-to-insert visual tools (no coding needed) and publish instantly to Community Problems.'
                    )}
                  </p>
                  <Link href="/setter" className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-gold hover:underline">
                    <span>{pick(uiLang, 'Buka Studio Setter', 'Open Setter Studio')}</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </section>

            {/* 02. OFFICIAL VS COMMUNITY & MODERATION */}
            <section id="pko-pkc" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">02 · {pick(uiLang, 'Jenis Soal & Moderasi', 'Problem Types & Moderation')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Soal Resmi (PKO) vs. Soal Komunitas (PKC)', 'Official (PKO) vs. Community (PKC) Problems')}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[2px] border border-gold/40 bg-panel p-4">
                  <div className="flex items-center justify-between">
                    <span className="mono text-xs font-semibold text-gold">PKO-XXXX</span>
                    <ShieldCheck className="h-4 w-4 text-ac" strokeWidth={1.5} />
                  </div>
                  <h3 className="mt-1.5 font-serif text-base font-medium text-fg">
                    {pick(uiLang, 'Soal Resmi (Official)', 'Official Problems')}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Dikurasi dan diterbitkan oleh tim admin Peakconomics setara standar ujian OSN/IEO. Percobaan pertamamu memengaruhi Rating Kompetitif dan peringkat Sekolah/Provinsi. Soal Resmi tidak dapat dihapus oleh dislike massal.',
                      'Curated and published by Peakconomics admins to match real OSN/IEO exam quality. Your first attempt affects your Competitive Rating and School/Province rankings. Official problems can never be auto-removed by dislike brigades.'
                    )}
                  </p>
                </div>

                <div className="rounded-[2px] border border-line bg-panel p-4">
                  <div className="flex items-center justify-between">
                    <span className="mono text-xs font-semibold text-fg">PKC-XXXX</span>
                    <Compass className="h-4 w-4 text-muted" strokeWidth={1.5} />
                  </div>
                  <h3 className="mt-1.5 font-serif text-base font-medium text-fg">
                    {pick(uiLang, 'Soal Komunitas (Community)', 'Community Problems')}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Ditulis oleh sesama pelajar dan langsung terbit seketika — tidak perlu menunggu antrean persetujuan admin. Percobaan pertamamu memengaruhi Casual Elo yang terpisah dari skor kompetitif.',
                      'Written by fellow members and published immediately — no waiting in an admin approval queue. Your first attempt moves your Casual Elo, completely separate from Competitive Rating.'
                    )}
                  </p>
                </div>
              </div>

              <div className="border-l-2 border-line-strong bg-panel/60 px-4 py-3 text-xs leading-relaxed text-muted">
                <strong className="font-semibold text-fg">
                  {pick(uiLang, 'Sistem Like & Dislike (Moderasi Otomatis): ', 'Likes, Dislikes & Auto-Moderation: ')}
                </strong>
                {pick(
                  uiLang,
                  'Siapa pun yang sudah masuk (kecuali pembuat soalnya sendiri) dapat menekan Like pada soal yang jelas dan bermanfaat, atau Dislike pada soal yang keliru/membingungkan. Urutkan tab Komunitas berdasarkan "Paling Disukai" untuk menemukan soal terbaik. Jika sebuah Soal Komunitas menerima lebih dari 15 dislike (16 atau lebih), sistem akan menghapusnya otomatis dari arsip publik tanpa merusak riwayat pengerjaanmu sebelumnya.',
                  'Any signed-in player (except the problem author) can Like strong problems or Dislike broken or unclear ones. Sort the Community tab by "Most Liked" to surface top problems first. If a Community problem receives more than 15 dislikes (16 or more), it is automatically removed from the public archive while keeping your past submission history intact.'
                )}
              </div>
            </section>

            {/* 03. RATINGS EXPLAINED SIMPLY */}
            <section id="ratings" className="scroll-mt-24 space-y-5">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">03 · {pick(uiLang, 'Peringkat & Elo', 'Ratings & Progression')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Sistem Rating Dijelaskan dengan Sederhana', 'Ratings Explained Simply (No Math Degree Needed)')}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs leading-relaxed">
                <div className="space-y-1.5 border-t border-line pt-3">
                  <div className="font-semibold text-gold">
                    {pick(uiLang, 'Dua Skor Terpisah (Mulai dari 1200)', 'Two Separate Scores (Starting at 1200)')}
                  </div>
                  <p className="text-muted">
                    {pick(
                      uiLang,
                      'Rating Kompetitif hanya berubah dari Soal Resmi (PKO) dan Kontes Resmi — skor ini menentukan peringkat Individu, Sekolah, dan Provinsi. Casual Elo hanya berubah dari Soal Komunitas (PKC), sehingga kamu bebas berlatih tanpa takut merusak peringkat resmi. Kedua skor memiliki lantai minimum 100.',
                      'Competitive Rating moves only from Official problems (PKO) and Formal Contests — driving Individual, School, and Province standings. Casual Elo moves only from Community problems (PKC), letting you explore community sets freely without risking your competitive rank. Both have a floor of 100.'
                    )}
                  </p>
                </div>

                <div className="space-y-1.5 border-t border-line pt-3">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, 'Aturan Percobaan Pertama & Provisional Boost', 'Attempt #1 Only & Provisional Boost')}
                  </div>
                  <p className="text-muted">
                    {pick(
                      uiLang,
                      'Hanya percobaan ke-1 pada tiap soal yang mengubah rating (+ jika benar, − jika salah). Mengulang soal yang sama di percobaan ke-2 dan seterusnya adalah mode latihan tanpa perubahan poin. Selama 10 percobaan berating pertamamu, kamu mendapat Provisional Boost (K=30) supaya rating cepat menyesuaikan kemampuan aslimu, lalu beralih ke K=20 yang lebih stabil.',
                      'Only your very first submission on a problem changes your rating (+ if right, − if wrong). Retrying afterward is unrated practice. During your first 10 rated problems on a track, a Provisional Boost (K=30) moves your score faster so you settle at your true level quickly, before switching to steady K=20.'
                    )}
                  </p>
                </div>
              </div>

              {/* Concrete Balanced Stakes Table */}
              <div className="overflow-x-auto rounded-[2px] border border-line bg-panel">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{pick(uiLang, 'Contoh Situasi (K=20 Standar)', 'Example Matchup (Standard K=20)')}</th>
                      <th className="text-right">{pick(uiLang, 'Jika Benar', 'If Correct')}</th>
                      <th className="text-right">{pick(uiLang, 'Jika Salah', 'If Wrong')}</th>
                      <th>{pick(uiLang, 'Artinya', 'What It Means')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STAKES_EXAMPLES.map((row) => (
                      <tr key={row.correct}>
                        <td className="font-medium text-fg">
                          {uiLang === 'id' ? row.scenarioId : row.scenarioEn}
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-semibold text-ac">
                          {row.correct}
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-semibold text-wa">
                          {row.wrong}
                        </td>
                        <td className="text-xs text-muted">
                          {uiLang === 'id' ? row.noteId : row.noteEn}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs leading-relaxed">
                <div className="border-l-2 border-ac bg-panel/50 px-3.5 py-2.5">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, 'Kalibrasi Kesulitan Otomatis', 'Auto-Calibrating Problem Difficulty')}
                  </div>
                  <p className="mt-1 text-muted">
                    {pick(
                      uiLang,
                      'Jika sebuah soal ternyata jauh lebih sulit atau lebih mudah dari perkiraan penulisnya, rating soal tersebut ikut naik atau turun otomatis berdasarkan hasil percobaan pertama para peserta (rentang 600–2600).',
                      'If a problem turns out harder or easier than its author initially guessed, its difficulty rating automatically adjusts up or down based on real solvers’ first attempts (bounded between 600 and 2600).'
                    )}
                  </p>
                </div>
                <div className="border-l-2 border-gold bg-panel/50 px-3.5 py-2.5">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, 'Grafik Riwayat Rating di Profil', 'Rating History Chart on Profiles')}
                  </div>
                  <p className="mt-1 text-muted">
                    {pick(
                      uiLang,
                      'Buka halaman profilmu untuk melihat grafik tren rating bergaya pasar finansial, lengkap dengan rating puncak, perubahan 30 hari terakhir, dan tab pemisah antara Rating Kompetitif dan Casual Elo.',
                      'Open any user profile to explore an interactive financial-style rating chart showing current rating, peak rating, 30-day change, and a clean switch between Competitive Rating and Casual Elo.'
                    )}
                  </p>
                </div>
              </div>

              {/* Rank Titles Table */}
              <div className="overflow-x-auto rounded-[2px] border border-line">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{pick(uiLang, 'Gelar Peringkat', 'Rank Title')}</th>
                      <th>{pick(uiLang, 'Tingkat', 'Tier')}</th>
                      <th className="text-right">{pick(uiLang, 'Rentang Rating', 'Rating Range')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {RATING_TIERS.map((tier) => {
                      const color = theme === 'dark' ? tier.darkHex : tier.lightHex;
                      return (
                        <tr key={tier.id}>
                          <td className="font-medium" style={{ color }}>
                            {uiLang === 'id' ? tier.nameId : tier.nameEn}
                          </td>
                          <td className="mono text-xs font-semibold" style={{ color }}>
                            {tier.shortLabel}
                          </td>
                          <td className="mono tabular-nums text-right text-xs text-muted">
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
            </section>

            {/* 04. SOLVING PROBLEMS & BUILT-IN STUDY TOOLS */}
            <section id="solver-desk" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">04 · {pick(uiLang, 'Meja Latihan Olimpiade', 'Olympiad Solver Desk')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Mengerjakan Soal & Alat Belajar Bawaan', 'Solving Problems & Built-In Study Tools')}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs leading-relaxed">
                <div className="rounded-[2px] border border-line bg-panel p-4">
                  <div className="flex items-center gap-2 font-semibold text-fg">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Eliminasi Coret & Pintasan Keyboard', 'Strike-Through & Keyboard Shortcuts')}</span>
                  </div>
                  <p className="mt-1.5 text-muted">
                    {pick(
                      uiLang,
                      'Pada soal pilihan ganda, klik ikon coret di sisi kanan (atau klik kanan pada opsi) untuk mencoret jawaban yang yakin salah. Gunakan tombol keyboard A–F atau 1–6 untuk memilih dan Enter untuk mengirim.',
                      'On multiple-choice problems, click the strike icon on the right (or right-click any choice) to cross out eliminated answers. Press A–F or 1–6 on your keyboard to pick an option, and Enter to submit.'
                    )}
                  </p>
                </div>

                <div className="rounded-[2px] border border-line bg-panel p-4">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, 'Coretan & Kalkulator Bawaan', 'Built-In Scratchpad & Calculator')}
                  </div>
                  <p className="mt-1.5 text-muted">
                    {pick(
                      uiLang,
                      'Buka tombol Coretan untuk mencatat hitungan (tersimpan otomatis per soal di perambanmu) atau buka Kalkulator (mendukung +, −, ×, ÷, pangkat ^, persen %, dan tanda kurung) tanpa meninggalkan halaman soal.',
                      'Toggle Scratchpad to jot down equations (auto-saved per problem in your browser) or open the Desk Calculator (+, −, ×, ÷, powers ^, %, and parentheses) without switching tabs.'
                    )}
                  </p>
                </div>

                <div className="rounded-[2px] border border-line bg-panel p-4">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, 'Satuan Angka, Toleransi, Petunjuk & Ukuran Teks', 'Numeric Units, Tolerance, Hints & A-/A+')}
                  </div>
                  <p className="mt-1.5 text-muted">
                    {pick(
                      uiLang,
                      'Soal numerik menampilkan satuan langsung di dalam kotak input (misal Rp atau %) serta toleransi pembulatan kecil agar selisih desimal tipis tetap dihitung benar. Kamu juga bisa memperbesar teks bacaan dengan A- / A+ dan membuka petunjuk opsional bila tersedia.',
                      'Numeric problems show the expected unit right inside the input box (such as Rp or %) alongside a built-in rounding tolerance. Adjust text size anytime with A- / A+, and reveal optional author hints when available.'
                    )}
                  </p>
                </div>

                <div className="rounded-[2px] border border-gold/40 bg-panel p-4">
                  <div className="font-semibold text-gold">
                    {pick(uiLang, 'Buku Kesalahan & Bookmark (/problems → Ulasan)', 'Mistake Notebook & Bookmarks (/problems → Review)')}
                  </div>
                  <p className="mt-1.5 text-muted">
                    {pick(
                      uiLang,
                      'Setiap soal yang salah pada Percobaan ke-1 otomatis masuk ke Buku Kesalahan di tab Ulasan. Tandai juga soal penting dengan ikon Bookmark agar mudah diulang sebelum hari lomba.',
                      'Every problem you miss on Attempt #1 is automatically saved into your Mistake Notebook under /problems → Review, alongside any problems you Bookmark manually for pre-exam revision.'
                    )}
                  </p>
                </div>
              </div>
            </section>

            {/* 05. WRITING PROBLEMS IN SETTER STUDIO */}
            <section id="setter-studio" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">05 · {pick(uiLang, 'Studio Setter', 'Setter Studio')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Menulis Soal Tanpa Coding atau LaTeX', 'Writing Problems (No Coding or LaTeX Needed)')}
                </h2>
              </div>

              <p className="text-sm leading-relaxed text-muted">
                {pick(
                  uiLang,
                  'Kamu cukup mengetik dalam bahasa biasa — misalnya P = 100 - 2Q atau Rp 50.000. Jika butuh format khusus, gunakan Visual Toolbar tepat di atas kotak teks:',
                  'You can write completely in plain text — like P = 100 - 2Q or 12.5%. Whenever you want richer formatting, use the Visual Toolbar directly above the editor:'
                )}
              </p>

              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <div className="border-t border-line pt-3">
                  <div className="inline-flex items-center gap-1.5 font-semibold text-fg">
                    <FileEdit className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Toolbar Visual & Rumus Sekali Klik', 'Visual Toolbar & One-Click Math')}</span>
                  </div>
                  <p className="mt-1 leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Tebal, Miring, Istilah Kunci, Kotak Studi Kasus, tombol ∑ Math & Econ (simbol Δ ε π, pembuat pecahan pembilang/penyebut, serta 8 template rumus OSN), pembuat Tabel visual, Matriks Payoff 2×2 Teori Permainan, dan unggah Gambar/Grafik langsung.',
                      'Bold, Italic, Key Term, Case Study Box, the ∑ Math & Econ drawer (symbols Δ ε π, a 2-field fraction builder, and 8 OSN formula templates), Visual Data Table builder, 2×2 Game Theory Payoff Matrix builder, and direct Image uploads.'
                    )}
                  </p>
                </div>

                <div className="border-t border-line pt-3">
                  <div className="font-semibold text-fg">
                    {pick(uiLang, '8 Diagram Ekonomi & Terbit Seketika', '8 Economics Diagrams & Instant Publish')}
                  </div>
                  <p className="mt-1 leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Lampirkan diagram kurva (Permintaan-Penawaran, AD–AS, IS–LM, Monopoli, PPF, Perdagangan & Tarif, Kurva Phillips, atau Lorenz & Gini) sebagai gambar statis di soal dan/atau simulator interaktif di pembahasan. Cek Pratinjau Langsung di sisi kanan, simpan sebagai Draf, atau klik Terbitkan Soal untuk langsung tayang.',
                      'Attach any of 8 models (Supply & Demand, AD–AS, IS–LM, Monopoly, PPF, Trade & Tariff, Phillips Curve, or Lorenz & Gini) as a read-only exam figure on the question and/or an interactive simulator in the solution. Check the sticky Live Preview and checklist, save a Draft, or click Publish Problem to go live immediately.'
                    )}
                  </p>
                </div>
              </div>
            </section>

            {/* 06. PEAK TRILLION DAILY GAME */}
            <section id="peak-trillion" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">06 · {pick(uiLang, 'Tantangan Harian', 'Daily Game')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Peak Trillion — Trivia Ekonomi Harian (/daily)', 'Peak Trillion — Daily Economics Game (/daily)')}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 text-xs leading-relaxed sm:grid-cols-2">
                <div className="space-y-1.5 border-t border-line pt-3">
                  <div className="inline-flex items-center gap-1.5 font-semibold text-fg">
                    <Landmark className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                    <span>{pick(uiLang, '7 Ronde · 25 Detik · Coba Lagi Bebas', '7 Rounds · 25 Seconds · Try Again Loop')}</span>
                  </div>
                  <p className="text-muted">
                    {pick(
                      uiLang,
                      'Setiap hari hadir 1 tema ekonomi luas (Mikro, Makro, Keuangan, Moneter, Internasional, Pembangunan, atau Sejarah Ekonomi — tanpa Akuntansi). Tiap ronde memberi waktu 25 detik. Jika tebakanmu belum cocok, kotak hanya bergetar dan kamu tetap bisa terus menebak sampai waktu habis.',
                      'Each day features 1 broad economics theme (Micro, Macro, Finance, Monetary, International, Development, or Economic History — no Accounting). Each round gives you 25 seconds. Wrong guesses shake the box without locking you out, so keep guessing until one lands.'
                    )}
                  </p>
                </div>

                <div className="space-y-1.5 border-t border-line pt-3">
                  <div className="inline-flex items-center gap-1.5 font-semibold text-fg">
                    <Award className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Koreksi Typo & Penjelajah Jawaban Penuh', 'Automatic Typo Help & Full Answer Explorer')}</span>
                  </div>
                  <p className="text-muted">
                    {pick(
                      uiLang,
                      'Salah ketik ringan (misal "inlfasi" → "inflasi") diselamatkan otomatis di server, sementara singkatan singkat seperti GDP vs GNP tetap dinilai persis. Setelah menyelesaikan ronde ke-7, seluruh daftar jawaban valid terbuka lengkap dikelompokkan berdasarkan kelangkaan.',
                      'Minor typos (like "inlfation" → "inflation") are rescued automatically on the server, while short acronyms like GDP vs. GNP stay exact. Finish Round 7 to unlock the Full Answer Explorer showing every valid answer grouped by rarity tier.'
                    )}
                  </p>
                </div>
              </div>

              {/* 7 Rarity Tiers Compact Table */}
              <div className="overflow-x-auto rounded-[2px] border border-line bg-panel">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-20">{pick(uiLang, 'Nilai', 'Value')}</th>
                      <th>{pick(uiLang, 'Tingkat Kelangkaan', 'Rarity Tier')}</th>
                      <th>{pick(uiLang, 'Makna', 'Meaning')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TRILLION_TIERS.map((tier) => (
                      <tr key={tier.pts}>
                        <td className={`mono tabular-nums text-xs font-semibold ${tier.pts === '$100M' ? 'text-gold' : tier.pts === '$0' ? 'text-wa' : 'text-fg'}`}>
                          {tier.pts}
                        </td>
                        <td className="font-medium text-fg">
                          {uiLang === 'id' ? tier.labelId : tier.labelEn}
                        </td>
                        <td className="text-xs text-muted">
                          {uiLang === 'id' ? tier.descId : tier.descEn}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 07. PLAIN-LANGUAGE GLOSSARY */}
            <section id="glossary" className="scroll-mt-24 space-y-4">
              <div className="border-b border-line pb-3">
                <p className="eyebrow text-gold">07 · {pick(uiLang, 'Kamus Istilah', 'Quick Reference')}</p>
                <h2 className="mt-1 font-serif text-2xl font-medium text-fg">
                  {pick(uiLang, 'Glosarium Bahasa Sederhana', 'Plain-Language Glossary')}
                </h2>
              </div>

              <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
                {GLOSSARY_ITEMS.map((item) => (
                  <div key={item.term} className="border-t border-line pt-3">
                    <dt className="mono text-xs font-semibold text-gold">{item.term}</dt>
                    <dd className="mt-1 text-xs leading-relaxed text-muted">
                      {uiLang === 'id' ? item.defId : item.defEn}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>
      </Container>
    </div>
  );
}
