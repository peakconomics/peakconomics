import { EconomicsDomain, LocalizedStatement, UiLanguage } from '@/lib/types';

export const DICTIONARY = {
  en: {
    nav_home: 'Home',
    nav_problems: 'Problems',
    nav_contests: 'Contests',
    nav_daily: 'Trillion',
    nav_submissions: 'Submissions',
    nav_ranking: 'Ranking',
    nav_setter: 'Setter',
    nav_info: 'Info',
    nav_guide: 'Guide',
    nav_about: 'About Us',
    official_problems: 'Official Problems',
    community_problems: 'Community Problems',
    sound_on: 'Sound On',
    sound_muted: 'Sound Muted',
    brand_sub: 'OSN Economics Platform',
    login: 'Log in',
    logout: 'Sign out',
    profile: 'My Profile',
    customize_profile: 'Customize Profile',
    settings: 'Settings',
    setter_studio: 'Setter Studio',
    continue_google: 'Continue with Google',
    welcome_title: 'Welcome to Peakconomics',
    welcome_sub: 'Please log in with your Google account.',
    welcome_back: 'Welcome back,',
    unrated: 'Unrated',
    rating: 'Rating',
    solved: 'Solved',
    browse_problems: 'Browse Problems',
    open_setter: 'Open Setter Studio',
    active_contests: 'Active Contests',
    no_contests: 'No active contests.',
    active_rooms: 'Active Multiplayer Rooms',
    no_rooms: 'No active rooms. Create one to start a match.',
    announcements: 'Announcements',
    no_announcements: 'No announcements yet.',
    top_ratings: 'Top ratings',
    no_rated: 'No rated users yet.',
    see_all: 'See all',
    lobby: 'Lobby',
    col_user: 'User',
    col_rating: 'Rating',
    col_status: 'Status',
    col_code: 'Code',
    col_title: 'Title',
    col_domain: 'Domain',
    col_type: 'Type',
    col_level: 'Level',
    col_solved: 'Solved',
    col_time: 'Time',
    col_problem: 'Problem',
    col_verdict: 'Verdict',
    col_score: 'Score',
    col_school: 'School',
    col_max: 'Max',
    loading: 'Loading…',
    error_generic: 'Something went wrong. Please try again.',
    config_title: 'Supabase is not configured',
    config_body:
      'Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local, apply the SQL migrations in supabase/migrations/, then restart the dev server.',
    login_required: 'Log in to continue.',
    no_problems: 'No problems yet.',
    propose_problem: 'Propose a Problem',
    no_submissions: 'No submissions yet.',
    no_contests_page: 'No contests yet.',
    create_contest: 'Create Contest',
    create_room: 'Create a Room',
    no_rooms_page: 'No open rooms yet.',
    no_proposals: 'You have not created any problems yet.',
    search_placeholder: 'Search code, title or tag…',
    all: 'All',
    domain_microeconomics: 'Microeconomics',
    domain_macroeconomics: 'Macroeconomics',
    domain_accounting: 'Accounting',
    domain_international: 'International Economics',
    domain_financial_literacy: 'Financial Literacy',
    domain_mathematical_economics: 'Mathematical Economics',
    verdict_ac: 'Accepted (AC)',
    verdict_wa: 'Wrong Answer (WA)',
    verdict_pr: 'Rubric / Peer Review Pending (PR)',
    submit: 'Submit',
    save: 'Save',
    cancel: 'Cancel',
    problems_bilingual_fallback: 'This problem is not available in the selected language yet; showing the other translation.',
  },
  id: {
    nav_home: 'Beranda',
    nav_problems: 'Soal',
    nav_contests: 'Kontes',
    nav_daily: 'Triliun',
    nav_submissions: 'Pengumpulan',
    nav_ranking: 'Peringkat',
    nav_setter: 'Setter',
    nav_info: 'Info',
    nav_guide: 'Panduan',
    nav_about: 'Tentang Kami',
    official_problems: 'Soal Resmi',
    community_problems: 'Soal Komunitas',
    sound_on: 'Suara Aktif',
    sound_muted: 'Suara Senyap',
    brand_sub: 'Platform Ekonomi OSN',
    login: 'Masuk',
    logout: 'Keluar',
    profile: 'Profil Saya',
    customize_profile: 'Kustomisasi Profil',
    settings: 'Pengaturan',
    setter_studio: 'Studio Setter',
    continue_google: 'Masuk dengan Google / Gmail',
    welcome_title: 'Selamat datang di Peakconomics',
    welcome_sub: 'Silakan masuk dengan akun Google Anda.',
    welcome_back: 'Selamat datang kembali,',
    unrated: 'Belum berating',
    rating: 'Rating',
    solved: 'Selesai',
    browse_problems: 'Jelajahi Soal',
    open_setter: 'Buka Studio Setter',
    active_contests: 'Kontes Aktif',
    no_contests: 'Belum ada kontes aktif.',
    active_rooms: 'Ruang Multipemain Aktif',
    no_rooms: 'Belum ada ruang aktif. Buat satu untuk memulai pertandingan.',
    announcements: 'Pengumuman',
    no_announcements: 'Belum ada pengumuman.',
    top_ratings: 'Peringkat teratas',
    no_rated: 'Belum ada pengguna berating.',
    see_all: 'Lihat semua',
    lobby: 'Lobi',
    col_user: 'Pengguna',
    col_rating: 'Rating',
    col_status: 'Status',
    col_code: 'Kode',
    col_title: 'Judul',
    col_domain: 'Domain',
    col_type: 'Tipe',
    col_level: 'Tingkat',
    col_solved: 'Selesai',
    col_time: 'Waktu',
    col_problem: 'Soal',
    col_verdict: 'Vonis',
    col_score: 'Skor',
    col_school: 'Sekolah',
    col_max: 'Maks',
    loading: 'Memuat…',
    error_generic: 'Terjadi kesalahan. Silakan coba lagi.',
    config_title: 'Supabase belum dikonfigurasi',
    config_body:
      'Isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di .env.local, jalankan migrasi SQL di supabase/migrations/, lalu restart dev server.',
    login_required: 'Masuk untuk melanjutkan.',
    no_problems: 'Belum ada soal.',
    propose_problem: 'Usulkan Soal',
    no_submissions: 'Belum ada pengumpulan.',
    no_contests_page: 'Belum ada kontes.',
    create_contest: 'Buat Kontes',
    create_room: 'Buat Ruang',
    no_rooms_page: 'Belum ada ruang terbuka.',
    no_proposals: 'Anda belum membuat soal.',
    search_placeholder: 'Cari kode, judul, atau tag…',
    all: 'Semua',
    domain_microeconomics: 'Mikroekonomi',
    domain_macroeconomics: 'Makroekonomi',
    domain_accounting: 'Akuntansi',
    domain_international: 'Ekonomi Internasional',
    domain_financial_literacy: 'Literasi Keuangan',
    domain_mathematical_economics: 'Ekonomi Matematika',
    verdict_ac: 'Diterima (AC)',
    verdict_wa: 'Jawaban Salah (WA)',
    verdict_pr: 'Menunggu Rubrik / Peer Review (PR)',
    submit: 'Kirim',
    save: 'Simpan',
    cancel: 'Batal',
    problems_bilingual_fallback: 'Soal ini belum tersedia dalam bahasa yang dipilih; menampilkan terjemahan lainnya.',
  },
} as const;

export type TranslationKey = keyof typeof DICTIONARY.en;

export function t(lang: UiLanguage, key: TranslationKey): string {
  return DICTIONARY[lang][key] ?? DICTIONARY.en[key];
}

/** Inline bilingual helper for page-specific copy: pick(lang, 'Indonesia', 'English'). */
export function pick(lang: UiLanguage, id: string, en: string): string {
  return lang === 'id' ? id : en;
}

export const ALL_DOMAINS: EconomicsDomain[] = [
  'microeconomics',
  'macroeconomics',
  'accounting',
  'international',
  'financial_literacy',
  'mathematical_economics',
];

export function domainLabel(lang: UiLanguage, domain: EconomicsDomain): string {
  return t(lang, `domain_${domain}` as TranslationKey);
}

interface ContentSource {
  statements: { id?: LocalizedStatement; en?: LocalizedStatement };
  editorials: { id?: string; en?: string };
}

export function resolveProblemContent<T extends ContentSource>(problem: T, preferredLang: UiLanguage) {
  const fallbackLang: UiLanguage = preferredLang === 'id' ? 'en' : 'id';
  const hasPreferred = Boolean(problem.statements[preferredLang]?.body);
  const langUsed: UiLanguage = hasPreferred
    ? preferredLang
    : problem.statements[fallbackLang]?.body
      ? fallbackLang
      : preferredLang;

  return {
    langUsed,
    isFallback: !hasPreferred && Boolean(problem.statements[fallbackLang]?.body),
    statement: problem.statements[langUsed] ?? problem.statements.id ?? problem.statements.en,
    editorial: problem.editorials[langUsed] || problem.editorials[fallbackLang] || '',
    hasId: Boolean(problem.statements.id?.body),
    hasEn: Boolean(problem.statements.en?.body),
  };
}
