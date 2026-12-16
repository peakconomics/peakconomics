import type { UiLanguage } from '@/lib/types';

export interface RatingChartCopyInput {
  eventCount: number;
  isOwnProfile: boolean;
  targetHandle: string;
  track: 'competitive' | 'casual';
  uiLang: UiLanguage;
}

export interface RatingChartEmptyCopy {
  headline: string;
  detail: string | null;
}

/**
 * Pure viewer-aware copy generator for `RatingHistoryChart`.
 * Ensures visitors viewing another player's profile NEVER see second-person instructions
 * telling them to "complete one more to plot your rating trend".
 */
export function getRatingChartEmptyCopy(input: RatingChartCopyInput): RatingChartEmptyCopy {
  const cleanHandle = input.targetHandle.replace(/^@+/, '').trim() || 'user';
  const atHandle = `@${cleanHandle}`;

  if (input.eventCount === 1) {
    if (!input.isOwnProfile) {
      return {
        headline:
          input.uiLang === 'id'
            ? `1 catatan berperingkat untuk ${atHandle}. Butuh 1 catatan berperingkat lagi untuk menampilkan garis tren.`
            : `1 rated entry logged for ${atHandle}. A second rated entry is needed to plot a trendline.`,
        detail: null,
      };
    }

    return {
      headline:
        input.uiLang === 'id'
          ? '1 percobaan berating tercatat — butuh 1 percobaan berating lagi untuk menampilkan garis tren.'
          : '1 rated entry logged — complete one more to plot your rating trend.',
      detail: null,
    };
  }

  // eventCount === 0
  if (!input.isOwnProfile) {
    return {
      headline:
        input.uiLang === 'id'
          ? `Belum ada catatan rating untuk ${atHandle} pada jalur ini.`
          : `No rated entries logged for ${atHandle} on this track yet.`,
      detail:
        input.track === 'competitive'
          ? input.uiLang === 'id'
            ? 'Garis tren akan tampil setelah pengguna menyelesaikan Soal Resmi (PKO) atau Kontes Formal.'
            : 'A trendline will appear once this player completes rated Official problems or Formal Contests.'
          : input.uiLang === 'id'
            ? 'Garis tren akan tampil setelah pengguna menyelesaikan Soal Komunitas (PKC).'
            : 'A trendline will appear once this player completes rated Community problems.',
    };
  }

  return {
    headline:
      input.uiLang === 'id'
        ? 'Belum ada data riwayat rating pada jalur ini.'
        : 'No rated history logged on this track yet.',
    detail:
      input.track === 'competitive'
        ? input.uiLang === 'id'
          ? 'Selesaikan percobaan pertama pada Soal Resmi (PKO) atau Kontes Formal untuk memetakan progres Rating Kompetitif.'
          : 'Complete rated Official problems or Formal Contests to chart your Competitive Rating progression.'
        : input.uiLang === 'id'
          ? 'Selesaikan percobaan pertama pada Soal Komunitas (PKC) untuk memetakan progres Casual Elo.'
          : 'Complete rated Community problems to chart your Casual Elo progression.',
  };
}
