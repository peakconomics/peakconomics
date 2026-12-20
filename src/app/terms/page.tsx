import type { Metadata } from 'next';
import { LEGAL_CONFIG } from '@/lib/legal-config';
import { LegalDocumentView, type LegalSection } from '@/components/legal/LegalDocumentView';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Terms of Service | Peakconomics',
  description:
    'Terms governing educational use, user-generated economics problems, fair play, and automated grading disclaimers on Peakconomics.',
  alternates: {
    canonical: '/terms',
  },
};

const TERMS_SECTIONS: LegalSection[] = [
  {
    id: 'educational-use',
    headingEn: 'Educational & Non-Commercial Use',
    headingId: 'Penggunaan Edukatif & Non-Komersial',
    paragraphsEn: [
      `${LEGAL_CONFIG.platformName} (${LEGAL_CONFIG.siteUrl}/) is provided free of charge for non-commercial educational study, olympiad preparation, and classroom practice in economics.`,
      'By accessing or signing in to Peakconomics, you agree to these Terms of Service and our Privacy Policy. You are responsible for maintaining the security of your signed-in Google account and for all activity performed under your profile.',
    ],
    paragraphsId: [
      `${LEGAL_CONFIG.platformName} (${LEGAL_CONFIG.siteUrl}/) disediakan secara gratis untuk pembelajaran edukatif non-komersial, persiapan olimpiade, dan latihan kelas di bidang ekonomi.`,
      'Dengan mengakses atau masuk ke Peakconomics, Anda menyetujui Ketentuan Layanan ini beserta Kebijakan Privasi kami. Anda bertanggung jawab menjaga keamanan akun Google yang terhubung serta seluruh aktivitas yang dilakukan melalui profil Anda.',
    ],
  },
  {
    id: 'user-generated-content',
    headingEn: 'User-Generated Content',
    headingId: 'Konten Buatan Pengguna',
    paragraphsEn: [
      'Registered learners may author Community problems (PKC-), submit essay peer reviews, post analytical discussions, and flag issues through the problem reporting tool.',
    ],
    paragraphsId: [
      'Peserta terdaftar dapat membuat soal Komunitas (PKC-), mengirimkan ulasan rekan (peer review) esai, menulis diskusi analitis, serta melaporkan kendala melalui fitur laporan soal.',
    ],
    bulletsEn: [
      'Originality and attribution: authors warrant that every problem, diagram, editorial, and peer review they submit is their own original work or properly attributed under applicable educational permissions and does not infringe third-party copyrights.',
      'Platform license: by publishing a community problem or review on Peakconomics, you grant Peakconomics a non-exclusive, royalty-free license to host, display, translate, and make the content available to learners for educational practice.',
      'Post-submission edit lock: once at least one learner submits an answer to a problem, the problem is locked against non-admin edits to preserve grading accuracy and Elo fairness. Only platform administrators may apply audited corrections.',
      'Community moderation: community problems exceeding community dislike thresholds or violating content standards may be removed automatically or by administrators.',
    ],
    bulletsId: [
      'Keaslian dan atribusi: pembuat soal menjamin bahwa setiap soal, diagram, pembahasan, dan ulasan rekan yang dikirimkan adalah karya asli atau memiliki atribusi yang tepat sesuai izin edukatif yang berlaku serta tidak melanggar hak cipta pihak ketiga.',
      'Lisensi platform: dengan menerbitkan soal komunitas atau ulasan di Peakconomics, Anda memberikan lisensi non-eksklusif bebas royalti kepada Peakconomics untuk menyimpan, menampilkan, menerjemahkan, dan menyediakannya bagi peserta untuk latihan belajar.',
      'Penguncian edit pasca-kiriman: begitu minimal satu peserta mengirimkan jawaban pada sebuah soal, soal akan dikunci dari pengeditan non-admin demi menjaga akurasi penilaian dan keadilan Elo. Hanya administrator platform yang dapat menerapkan koreksi teraudit.',
      'Moderasi komunitas: soal komunitas yang melampaui ambang batas dislike komunitas atau melanggar standar konten dapat dihapus secara otomatis maupun oleh administrator.',
    ],
  },
  {
    id: 'fair-play',
    headingEn: 'Fair Play & Competition Integrity',
    headingId: 'Integritas & Keadilan Kompetisi',
    paragraphsEn: [
      'Peakconomics ratings, leaderboards, and timed contests depend on honest academic effort. The following behaviors are strictly prohibited:',
    ],
    paragraphsId: [
      'Rating, papan peringkat, dan kontes berbatas waktu di Peakconomics bergantung pada usaha akademik yang jujur. Tindakan berikut dilarang keras:',
    ],
    bulletsEn: [
      'Automated scraping, bulk harvesting of problem statements, or unauthorized API abuse.',
      'Rating farming, answer-key sharing during active contests, or operating multiple accounts (multi-accounting) to manipulate Competitive Rating, Casual Elo, or school/province rankings.',
      'Prompt injection or adversarial inputs designed to manipulate automated essay grading or Peak Trillion scoring.',
      'Bypassing, tampering with, or circumventing Tab-Lock exam controls, fullscreen enforcement, per-question cooldowns, or server-side answer key locks.',
      'Enforcement: administrators may remove violating content, reset or adjust fraudulent ratings, disqualify contest entries, or suspend offending accounts without prior notice.',
    ],
    bulletsId: [
      'Scraping otomatis, pengambilan massal pernyataan soal, atau penyalahgunaan API tanpa izin.',
      'Manipulasi rating (rating farming), berbagi kunci jawaban selama kontes aktif, atau mengoperasikan banyak akun (multi-accounting) untuk memengaruhi Rating Kompetitif, Casual Elo, maupun peringkat sekolah/provinsi.',
      'Prompt injection atau masukan manipulatif yang dirancang untuk mengakali penilaian esai otomatis atau skor Peak Trillion.',
      'Melewati, mengubah, atau mengakali pengawasan ujian Tab-Lock, mode layar penuh, jeda waktu antar-jawaban, atau penguncian kunci jawaban di sisi server.',
      'Penegakan aturan: administrator berhak menghapus konten yang melanggar, mengatur ulang atau menyesuaikan rating curang, mendiskualifikasi peserta kontes, atau menangguhkan akun pelanggar tanpa pemberitahuan sebelumnya.',
    ],
  },
  {
    id: 'disclaimers',
    headingEn: 'Automated Grading & Service Disclaimers',
    headingId: 'Penafian Penilaian Otomatis & Layanan',
    paragraphsEn: [
      'Automated AI essay reviews, peer reviews, Peak Trillion answer banks, and community-authored editorials are provided strictly as educational study aids. While we strive for analytical rigor, automated feedback and community content may occasionally contain inaccuracies or omissions.',
      'Peakconomics is provided on an "as is" and "as available" basis without warranties of any kind, whether express or implied, including uninterrupted availability or error-free operation. We may update features, rating formulas, or these Terms as the platform evolves.',
      `If you have questions about these Terms or wish to report an integrity concern, contact us at ${LEGAL_CONFIG.contactEmail}.`,
    ],
    paragraphsId: [
      'Ulasan esai otomatis berbasis AI, ulasan rekan, bank jawaban Peak Trillion, dan pembahasan buatan komunitas disediakan semata-mata sebagai alat bantu belajar edukatif. Meski kami mengutamakan ketepatan analitis, umpan balik otomatis dan konten komunitas sesekali dapat mengandung ketidaktepatan atau kekeliruan.',
      'Peakconomics disediakan sebagaimana adanya ("as is") dan sesuai ketersediaan ("as available") tanpa jaminan dalam bentuk apa pun, baik tersurat maupun tersirat, termasuk ketersediaan tanpa gangguan atau bebas kesalahan. Kami dapat memperbarui fitur, rumus rating, atau Ketentuan ini seiring perkembangan platform.',
      `Jika Anda memiliki pertanyaan mengenai Ketentuan ini atau ingin melaporkan masalah integritas, hubungi kami melalui ${LEGAL_CONFIG.contactEmail}.`,
    ],
  },
];

export default function TermsOfServicePage() {
  return (
    <LegalDocumentView
      docType="terms"
      titleEn="Terms of Service"
      titleId="Ketentuan Layanan"
      subtitleEn="Rules for non-commercial educational use, community problem authorship, fair play, and automated review disclaimers on Peakconomics."
      subtitleId="Aturan penggunaan edukatif non-komersial, pembuatan soal komunitas, integritas kompetisi, dan penafian penilaian otomatis di Peakconomics."
      sections={TERMS_SECTIONS}
    />
  );
}
