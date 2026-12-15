export interface RatingTierInfo {
  id: 'osn-k' | 'osn-p' | 'osn-n' | 'pelatnas' | 'ieo-gm';
  nameId: string;
  nameEn: string;
  shortLabel: string;
  minRating: number;
  maxRating: number | null;
  lightHex: string;
  darkHex: string;
  badgeBgLight: string;
  badgeBgDark: string;
  hasGrandmasterRing: boolean;
}

export const RATING_TIERS: RatingTierInfo[] = [
  {
    id: 'osn-k',
    nameId: 'OSN-K (Kabupaten/Kota)',
    nameEn: 'OSN-K (District)',
    shortLabel: 'OSN-K',
    minRating: 0,
    maxRating: 1199,
    lightHex: '#64746B',
    darkHex: '#94A39B',
    badgeBgLight: '#EEF2EF',
    badgeBgDark: '#1C2823',
    hasGrandmasterRing: false,
  },
  {
    id: 'osn-p',
    nameId: 'OSN-P (Provinsi)',
    nameEn: 'OSN-P (Provincial)',
    shortLabel: 'OSN-P',
    minRating: 1200,
    maxRating: 1499,
    lightHex: '#2D6A4F',
    darkHex: '#52B788',
    badgeBgLight: '#E3F1E8',
    badgeBgDark: '#173226',
    hasGrandmasterRing: false,
  },
  {
    id: 'osn-n',
    nameId: 'OSN-N (Nasional)',
    nameEn: 'OSN-N (National)',
    shortLabel: 'OSN-N',
    minRating: 1500,
    maxRating: 1799,
    lightHex: '#0F9D58',
    darkHex: '#34D399',
    badgeBgLight: '#DCFCE7',
    badgeBgDark: '#103526',
    hasGrandmasterRing: false,
  },
  {
    id: 'pelatnas',
    nameId: 'Pelatnas (National Camp)',
    nameEn: 'Pelatnas (National Camp)',
    shortLabel: 'Pelatnas',
    minRating: 1800,
    maxRating: 2099,
    lightHex: '#0B6E75',
    darkHex: '#2DD4BF',
    badgeBgLight: '#E0F4F5',
    badgeBgDark: '#0F2E32',
    hasGrandmasterRing: false,
  },
  {
    id: 'ieo-gm',
    nameId: 'IEO Grandmaster',
    nameEn: 'IEO Grandmaster',
    shortLabel: 'IEO GM',
    minRating: 2100,
    maxRating: null,
    lightHex: '#B47B00',
    darkHex: '#FBBF24',
    badgeBgLight: '#FEF3C7',
    badgeBgDark: '#2E230B',
    hasGrandmasterRing: true,
  },
];

export function getRatingTier(rating: number): RatingTierInfo {
  if (rating >= 2100) return RATING_TIERS[4];
  if (rating >= 1800) return RATING_TIERS[3];
  if (rating >= 1500) return RATING_TIERS[2];
  if (rating >= 1200) return RATING_TIERS[1];
  return RATING_TIERS[0];
}

export function formatRatingDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return `${delta}`;
}

export function formatCurrencyIdr(value: number): string {
  return new Intl.NumberFormat('id-ID').format(Math.round(value));
}

export function calculateArenaEloDelta(
  myRating: number,
  oppAvgRating: number,
  rank: number,
  totalPlayers: number
): number {
  if (totalPlayers <= 1) return 0;
  const actualScore = (totalPlayers - rank) / (totalPlayers - 1);
  const expectedScore = 1 / (1 + Math.pow(10, (oppAvgRating - myRating) / 400));
  const kFactor = 32;
  return Math.round(kFactor * (actualScore - expectedScore));
}
