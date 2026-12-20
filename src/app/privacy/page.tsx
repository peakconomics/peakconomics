import type { Metadata } from 'next';
import { LEGAL_CONFIG } from '@/lib/legal-config';
import { LegalDocumentView, type LegalSection } from '@/components/legal/LegalDocumentView';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Privacy Policy | Peakconomics',
  description:
    'How Peakconomics collects, uses, stores, and protects account, submission, and Google OAuth sign-in data.',
  alternates: {
    canonical: '/privacy',
  },
};

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    id: 'who-we-are',
    headingEn: 'Who We Are',
    headingId: 'Tentang Kami',
    paragraphsEn: [
      `${LEGAL_CONFIG.platformName} (${LEGAL_CONFIG.siteUrl}/) is an independent, non-commercial educational economics problem-solving and competition platform designed for olympiad students, educators, and economics learners.`,
      `This Privacy Policy explains what limited personal information we collect when you browse or sign in to ${LEGAL_CONFIG.platformName}, how third-party infrastructure providers process that data to operate the platform, and how you can export or permanently delete your account data.`,
    ],
    paragraphsId: [
      `${LEGAL_CONFIG.platformName} (${LEGAL_CONFIG.siteUrl}/) adalah platform edukatif non-komersial yang independen untuk latihan soal dan kompetisi ekonomi bagi pelajar olimpiade, pengajar, serta pemelajar ekonomi.`,
      `Kebijakan Privasi ini menjelaskan data pribadi terbatas apa saja yang kami kumpulkan saat Anda menjelajah atau masuk ke ${LEGAL_CONFIG.platformName}, bagaimana penyedia infrastruktur pihak ketiga memproses data tersebut untuk menjalankan platform, serta cara Anda mengekspor atau menghapus data akun secara permanen.`,
    ],
  },
  {
    id: 'data-we-collect',
    headingEn: 'Data We Collect',
    headingId: 'Data yang Kami Kumpulkan',
    paragraphsEn: [
      'You may browse public problems, guides, rankings, and legal pages without signing in. When you sign in with Google or submit learning activity, we collect only the data required to run the platform:',
    ],
    paragraphsId: [
      'Anda dapat menjelajahi soal publik, panduan, peringkat, dan halaman hukum tanpa masuk. Saat Anda masuk dengan Google atau mengirimkan aktivitas belajar, kami hanya mengumpulkan data yang diperlukan untuk menjalankan platform:',
    ],
    bulletsEn: [
      'Google OAuth sign-in data: your email address, basic display name, and profile photo obtained strictly via standard openid, email, and profile scopes. We do not request access to Gmail messages, Google Drive files, contacts, or calendars.',
      'User-provided profile and activity data: your chosen display username (handle), optional school and province affiliation for leaderboards, problem submissions, Competitive and Casual Elo rating history, authored community problems, peer reviews, and problem issue reports.',
      'Local browser storage (localStorage and sessionStorage): used strictly for authentication sessions, unsaved problem and answer drafts, per-question answer cooldown timers, theme/language preferences, and short-lived client-side bandwidth caching.',
    ],
    bulletsId: [
      'Data masuk Google OAuth: alamat email, nama tampilan dasar, dan foto profil yang diperoleh secara ketat melalui cakupan standar openid, email, dan profile. Kami tidak meminta akses ke pesan Gmail, berkas Google Drive, kontak, atau kalender.',
      'Data profil dan aktivitas yang diberikan pengguna: nama pengguna (handle) pilihan Anda, afiliasi sekolah dan provinsi opsional untuk papan peringkat, kiriman jawaban soal, riwayat rating Elo Kompetitif dan Kasual, soal komunitas yang Anda buat, ulasan rekan (peer review), serta laporan masalah soal.',
      'Penyimpanan lokal peramban (localStorage dan sessionStorage): digunakan secara ketat untuk sesi autentikasi, draf soal dan jawaban yang belum tersimpan, pengatur waktu jeda per soal, preferensi tema/bahasa, serta cache sisi klien berjangka pendek untuk menghemat bandwidth.',
    ],
  },
  {
    id: 'how-we-use-data',
    headingEn: 'How We Use Data & Third-Party Service Providers',
    headingId: 'Penggunaan Data & Penyedia Layanan Pihak Ketiga',
    paragraphsEn: [
      'We use your information strictly to authenticate your account, grade problem and contest submissions, maintain fair Elo ratings and leaderboards, moderate reported issues, and display your personal learning progress.',
      'Peakconomics relies on three vetted third-party infrastructure providers to deliver core functionality:',
    ],
    paragraphsId: [
      'Kami menggunakan informasi Anda secara ketat untuk mengautentikasi akun Anda, menilai kiriman soal dan kontes, menjaga keadilan rating Elo serta papan peringkat, memoderasi laporan masalah soal, dan menampilkan perkembangan belajar pribadi Anda.',
      'Peakconomics mengandalkan tiga penyedia infrastruktur pihak ketiga untuk menjalankan fungsi utama platform:',
    ],
    bulletsEn: [
      'Supabase: provides user authentication, PostgreSQL database hosting, row-level access controls, and problem diagram image storage.',
      'Vercel: provides web application hosting, HTTPS delivery, and CDN edge caching for public problem catalogs and static assets.',
      'Google Gemini API: processes submitted essay text strictly on demand to generate structured automated rubric feedback for the solver.',
      'Strict privacy commitments: Peakconomics does NOT sell personal data, does NOT rent or share personal data with data brokers, does NOT run third-party advertising trackers, and uses Google user data strictly to authenticate user accounts and display personal learning progress.',
    ],
    bulletsId: [
      'Supabase: menyediakan autentikasi pengguna, hosting basis data PostgreSQL, kontrol akses tingkat baris (RLS), serta penyimpanan gambar diagram soal.',
      'Vercel: menyediakan hosting aplikasi web, pengiriman HTTPS, dan cache CDN edge untuk katalog soal publik serta aset statis.',
      'Google Gemini API: memproses teks esai yang dikirimkan secara ketat sesuai permintaan untuk menghasilkan umpan balik penilaian rubrik otomatis bagi peserta.',
      'Komitmen privasi ketat: Peakconomics TIDAK menjual data pribadi, TIDAK menyewakan atau membagikan data pribadi kepada pialang data, TIDAK menjalankan pelacak iklan pihak ketiga, dan menggunakan data pengguna Google secara ketat untuk mengautentikasi akun serta menampilkan progres belajar pribadi.',
    ],
  },
  {
    id: 'data-retention-and-deletion',
    headingEn: 'Data Retention & Account Deletion',
    headingId: 'Penyimpanan Data & Penghapusan Akun',
    paragraphsEn: [
      'We retain your account profile, submission records, and rating history while your account remains active so your progress, Mistake Notebook, and leaderboard history remain accurate.',
      `You may request a copy (export) or permanent deletion of your account and all associated personal data at any time by emailing ${LEGAL_CONFIG.contactEmail} from your registered Google email address. We verify ownership and process all export and deletion requests within ${LEGAL_CONFIG.deletionResponseDays} days.`,
      'Where public community problems authored by you already have submissions from other learners, we may anonymize author attribution while removing your personal profile details so existing learners do not lose their solved history.',
    ],
    paragraphsId: [
      'Kami menyimpan profil akun, catatan kiriman, dan riwayat rating selama akun Anda aktif agar progres belajar, Buku Kesalahan, dan riwayat papan peringkat Anda tetap akurat.',
      `Anda dapat meminta salinan (ekspor) atau penghapusan permanen atas akun dan seluruh data pribadi terkait kapan saja dengan mengirim email ke ${LEGAL_CONFIG.contactEmail} dari alamat email Google terdaftar Anda. Kami memverifikasi kepemilikan dan memproses setiap permintaan ekspor maupun penghapusan dalam waktu maksimal ${LEGAL_CONFIG.deletionResponseDays} hari.`,
      'Apabila soal komunitas publik yang Anda buat sudah memiliki kiriman jawaban dari peserta lain, kami dapat menganonimkan atribusi penulis sambil menghapus seluruh rincian profil pribadi Anda agar peserta lain tidak kehilangan riwayat pengerjaannya.',
    ],
  },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalDocumentView
      docType="privacy"
      titleEn="Privacy Policy"
      titleId="Kebijakan Privasi"
      subtitleEn="Plain-language summary of how Peakconomics handles your Google account information, learning submissions, and deletion rights."
      subtitleId="Ringkasan lugas mengenai cara Peakconomics mengelola informasi akun Google, kiriman belajar, dan hak penghapusan data Anda."
      sections={PRIVACY_SECTIONS}
    />
  );
}
