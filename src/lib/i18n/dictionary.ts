import { EconomicsDomain, LocalizedStatement, UiLanguage } from '@/lib/types';
import { ACTIVE_ECONOMICS_DOMAINS, normalizePublicDomain } from '@/lib/domains';
import {
  EditorialsInput,
  normalizeEditorialsMap,
  normalizeStatementsMap,
  resolveBilingualPair,
  resolveLocalizedText,
  resolveProblemTitle,
  StatementsInput,
} from '@/lib/i18n/localized';

export {
  ACTIVE_ECONOMICS_DOMAINS,
  normalizeEditorialsMap,
  normalizePublicDomain,
  normalizeStatementsMap,
  resolveBilingualPair,
  resolveLocalizedText,
  resolveProblemTitle,
};
export type { EditorialsInput, LocalizedTextInput, ProblemTitleCarrier, StatementsInput } from '@/lib/i18n/localized';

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
    brand_sub: 'Economics Problem Solving',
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
    search_placeholder: 'Search code or title…',
    all: 'All',
    domain_microeconomics: 'Microeconomics',
    domain_macroeconomics: 'Macroeconomics',
    domain_international: 'International Economics',
    domain_financial_literacy: 'Monetary & Finance',
    domain_mathematical_economics: 'Mathematical Economics',
    verdict_ac: 'Accepted (AC)',
    verdict_wa: 'Wrong Answer (WA)',
    verdict_pr: 'Rubric / Peer Review Pending (PR)',
    submit: 'Submit',
    save: 'Save',
    cancel: 'Cancel',
    problems_bilingual_fallback: 'This problem is not available in the selected language yet; showing the other translation.',
    pagination_prev: 'Previous',
    pagination_next: 'Next',
    pagination_per_page: 'per page',
    pagination_aria: 'Pagination',
    reset_filters: 'Reset filters',
    rating_range_warning: 'Minimum rating exceeds maximum rating.',
    guest_headline: 'Economics Problem Solving & Competitions',
    daily_edition: 'DAILY EDITION',
    open_edition: 'Open Edition',
    play_today_edition: "Play Today's Edition",
    view_vault_answers: 'View Vault & Answers',
    recommended_for_you: 'RECOMMENDED FOR YOU',
    featured_problems: 'FEATURED PROBLEMS',
    browse_all: 'Browse all',
    solve_cta: 'Solve',
    no_live_contests: 'No live contests right now',
    enter_contest: 'Enter Contest',
    view_details: 'View Details',
    browse_past_contests: 'Browse past contests',
    dispatch_btn: '+ Dispatch',
    read_more: 'Read more',
    show_less: 'Show less',
    no_rated_players: 'No rated players yet.',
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
    brand_sub: 'Pemecahan Masalah Ekonomi',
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
    unrated: 'Belum berperingkat',
    rating: 'Rating',
    solved: 'Selesai',
    browse_problems: 'Jelajahi Soal',
    open_setter: 'Buka Studio Soal',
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
    search_placeholder: 'Cari kode atau judul…',
    all: 'Semua',
    domain_microeconomics: 'Mikroekonomi',
    domain_macroeconomics: 'Makroekonomi',
    domain_international: 'Ekonomi Internasional',
    domain_financial_literacy: 'Moneter & Keuangan',
    domain_mathematical_economics: 'Ekonomi Matematika',
    verdict_ac: 'Diterima (AC)',
    verdict_wa: 'Jawaban Salah (WA)',
    verdict_pr: 'Menunggu Rubrik / Peer Review (PR)',
    submit: 'Kirim',
    save: 'Simpan',
    cancel: 'Batal',
    problems_bilingual_fallback: 'Soal ini belum tersedia dalam bahasa yang dipilih; menampilkan terjemahan lainnya.',
    pagination_prev: 'Sebelumnya',
    pagination_next: 'Berikutnya',
    pagination_per_page: 'per halaman',
    pagination_aria: 'Navigasi halaman',
    reset_filters: 'Reset filter',
    rating_range_warning: 'Rating minimum melebihi rating maksimum.',
    guest_headline: 'Latihan & Kompetisi Problem Solving Ekonomi',
    daily_edition: 'EDISI HARIAN',
    open_edition: 'Buka Edisi',
    play_today_edition: 'Mainkan Edisi Hari Ini',
    view_vault_answers: 'Lihat Arsip & Jawaban',
    recommended_for_you: 'REKOMENDASI UNTUKMU',
    featured_problems: 'SOAL PILIHAN',
    browse_all: 'Lihat semua',
    solve_cta: 'Kerjakan',
    no_live_contests: 'Belum ada kontes aktif saat ini',
    enter_contest: 'Masuk Kontes',
    view_details: 'Lihat Detail',
    browse_past_contests: 'Lihat arsip kontes',
    dispatch_btn: '+ Pengumuman',
    read_more: 'Baca selengkapnya',
    show_less: 'Ringkas',
    no_rated_players: 'Belum ada peserta berperingkat.',
  },
} as const;

export type TranslationKey = keyof typeof DICTIONARY.en;

export function t(lang: UiLanguage, key: TranslationKey): string {
  const dict = DICTIONARY[lang] ?? DICTIONARY.en;
  return dict[key] ?? DICTIONARY.en[key] ?? String(key);
}

/** Inline bilingual helper for page-specific copy: pick(lang, 'Indonesia', 'English'). */
export function pick(lang: UiLanguage, id: string, en: string): string {
  return lang === 'id' ? id : en;
}

export const ALL_DOMAINS: EconomicsDomain[] = [...ACTIVE_ECONOMICS_DOMAINS];

export function domainLabel(lang: UiLanguage, domain: EconomicsDomain | string | null | undefined): string {
  if (!domain) return '';
  const normalized = normalizePublicDomain(domain);
  const key = `domain_${normalized}` as TranslationKey;
  const dict = DICTIONARY[lang] ?? DICTIONARY.en;
  return dict[key] ?? DICTIONARY.en[key] ?? String(normalized);
}

interface ContentSource {
  code?: string | null;
  title?: string | { id?: string | null; en?: string | null } | null;
  statements?: StatementsInput;
  editorials?: EditorialsInput;
}

export function resolveProblemContent<T extends ContentSource>(
  problem: T | null | undefined,
  preferredLang: UiLanguage
) {
  const stmts = normalizeStatementsMap(problem?.statements);
  const eds = normalizeEditorialsMap(problem?.editorials);
  const fallbackLang: UiLanguage = preferredLang === 'id' ? 'en' : 'id';

  const hasPreferredBody = Boolean(stmts[preferredLang].body.trim());
  const hasFallbackBody = Boolean(stmts[fallbackLang].body.trim());
  const hasPreferredTitle = Boolean(stmts[preferredLang].title.trim());
  const hasFallbackTitle = Boolean(stmts[fallbackLang].title.trim());

  const hasPreferred = hasPreferredBody || (!hasFallbackBody && hasPreferredTitle);
  const langUsed: UiLanguage = hasPreferred
    ? preferredLang
    : hasFallbackBody || hasFallbackTitle
      ? fallbackLang
      : preferredLang;

  const chosen = stmts[langUsed];
  const mergedStatement: LocalizedStatement = {
    ...chosen,
    title: resolveProblemTitle(
      { code: problem?.code, title: problem?.title, statements: stmts },
      langUsed,
      ''
    ),
    body: chosen.body || stmts[fallbackLang].body || '',
  };

  return {
    langUsed,
    isFallback: !hasPreferredBody && hasFallbackBody,
    statement: mergedStatement,
    editorial: resolveLocalizedText(eds, langUsed, ''),
    hasId: Boolean(stmts.id.body.trim()),
    hasEn: Boolean(stmts.en.body.trim()),
  };
}
