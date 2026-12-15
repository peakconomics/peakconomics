import type { UiLanguage } from '@/lib/types';

export interface ProvinceEntry {
  /** Canonical stored string in public.profiles.province */
  value: string;
  labelId: string;
  labelEn: string;
  regionId: string;
  regionEn: string;
}

/**
 * Canonical list of all 38 Indonesian provinces (including the 4 newer Papua provinces:
 * Papua Selatan, Papua Tengah, Papua Pegunungan, and Papua Barat Daya)
 * plus an International / Luar Negeri option.
 */
export const INDONESIA_PROVINCES: ProvinceEntry[] = [
  // Sumatera (10)
  { value: 'Aceh', labelId: 'Aceh', labelEn: 'Aceh', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Sumatera Utara', labelId: 'Sumatera Utara', labelEn: 'North Sumatra', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Sumatera Barat', labelId: 'Sumatera Barat', labelEn: 'West Sumatra', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Riau', labelId: 'Riau', labelEn: 'Riau', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Kepulauan Riau', labelId: 'Kepulauan Riau', labelEn: 'Riau Islands', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Jambi', labelId: 'Jambi', labelEn: 'Jambi', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Bengkulu', labelId: 'Bengkulu', labelEn: 'Bengkulu', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Sumatera Selatan', labelId: 'Sumatera Selatan', labelEn: 'South Sumatra', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Kepulauan Bangka Belitung', labelId: 'Kepulauan Bangka Belitung', labelEn: 'Bangka Belitung Islands', regionId: 'Sumatera', regionEn: 'Sumatra' },
  { value: 'Lampung', labelId: 'Lampung', labelEn: 'Lampung', regionId: 'Sumatera', regionEn: 'Sumatra' },

  // Jawa (6)
  { value: 'Banten', labelId: 'Banten', labelEn: 'Banten', regionId: 'Jawa', regionEn: 'Java' },
  { value: 'DKI Jakarta', labelId: 'DKI Jakarta', labelEn: 'DKI Jakarta', regionId: 'Jawa', regionEn: 'Java' },
  { value: 'Jawa Barat', labelId: 'Jawa Barat', labelEn: 'West Java', regionId: 'Jawa', regionEn: 'Java' },
  { value: 'Jawa Tengah', labelId: 'Jawa Tengah', labelEn: 'Central Java', regionId: 'Jawa', regionEn: 'Java' },
  { value: 'DI Yogyakarta', labelId: 'DI Yogyakarta', labelEn: 'Special Region of Yogyakarta', regionId: 'Jawa', regionEn: 'Java' },
  { value: 'Jawa Timur', labelId: 'Jawa Timur', labelEn: 'East Java', regionId: 'Jawa', regionEn: 'Java' },

  // Bali & Nusa Tenggara (3)
  { value: 'Bali', labelId: 'Bali', labelEn: 'Bali', regionId: 'Bali & Nusa Tenggara', regionEn: 'Bali & Nusa Tenggara' },
  { value: 'Nusa Tenggara Barat', labelId: 'Nusa Tenggara Barat', labelEn: 'West Nusa Tenggara', regionId: 'Bali & Nusa Tenggara', regionEn: 'Bali & Nusa Tenggara' },
  { value: 'Nusa Tenggara Timur', labelId: 'Nusa Tenggara Timur', labelEn: 'East Nusa Tenggara', regionId: 'Bali & Nusa Tenggara', regionEn: 'Bali & Nusa Tenggara' },

  // Kalimantan (5)
  { value: 'Kalimantan Barat', labelId: 'Kalimantan Barat', labelEn: 'West Kalimantan', regionId: 'Kalimantan', regionEn: 'Kalimantan' },
  { value: 'Kalimantan Tengah', labelId: 'Kalimantan Tengah', labelEn: 'Central Kalimantan', regionId: 'Kalimantan', regionEn: 'Kalimantan' },
  { value: 'Kalimantan Selatan', labelId: 'Kalimantan Selatan', labelEn: 'South Kalimantan', regionId: 'Kalimantan', regionEn: 'Kalimantan' },
  { value: 'Kalimantan Timur', labelId: 'Kalimantan Timur', labelEn: 'East Kalimantan', regionId: 'Kalimantan', regionEn: 'Kalimantan' },
  { value: 'Kalimantan Utara', labelId: 'Kalimantan Utara', labelEn: 'North Kalimantan', regionId: 'Kalimantan', regionEn: 'Kalimantan' },

  // Sulawesi (6)
  { value: 'Sulawesi Utara', labelId: 'Sulawesi Utara', labelEn: 'North Sulawesi', regionId: 'Sulawesi', regionEn: 'Sulawesi' },
  { value: 'Gorontalo', labelId: 'Gorontalo', labelEn: 'Gorontalo', regionId: 'Sulawesi', regionEn: 'Sulawesi' },
  { value: 'Sulawesi Tengah', labelId: 'Sulawesi Tengah', labelEn: 'Central Sulawesi', regionId: 'Sulawesi', regionEn: 'Sulawesi' },
  { value: 'Sulawesi Barat', labelId: 'Sulawesi Barat', labelEn: 'West Sulawesi', regionId: 'Sulawesi', regionEn: 'Sulawesi' },
  { value: 'Sulawesi Selatan', labelId: 'Sulawesi Selatan', labelEn: 'South Sulawesi', regionId: 'Sulawesi', regionEn: 'Sulawesi' },
  { value: 'Sulawesi Tenggara', labelId: 'Sulawesi Tenggara', labelEn: 'Southeast Sulawesi', regionId: 'Sulawesi', regionEn: 'Sulawesi' },

  // Maluku (2)
  { value: 'Maluku', labelId: 'Maluku', labelEn: 'Maluku', regionId: 'Maluku', regionEn: 'Maluku' },
  { value: 'Maluku Utara', labelId: 'Maluku Utara', labelEn: 'North Maluku', regionId: 'Maluku', regionEn: 'Maluku' },

  // Papua (6 — including the 4 newer provinces)
  { value: 'Papua', labelId: 'Papua', labelEn: 'Papua', regionId: 'Papua', regionEn: 'Papua' },
  { value: 'Papua Barat', labelId: 'Papua Barat', labelEn: 'West Papua', regionId: 'Papua', regionEn: 'Papua' },
  { value: 'Papua Barat Daya', labelId: 'Papua Barat Daya', labelEn: 'Southwest Papua', regionId: 'Papua', regionEn: 'Papua' },
  { value: 'Papua Tengah', labelId: 'Papua Tengah', labelEn: 'Central Papua', regionId: 'Papua', regionEn: 'Papua' },
  { value: 'Papua Pegunungan', labelId: 'Papua Pegunungan', labelEn: 'Highland Papua', regionId: 'Papua', regionEn: 'Papua' },
  { value: 'Papua Selatan', labelId: 'Papua Selatan', labelEn: 'South Papua', regionId: 'Papua', regionEn: 'Papua' },

  // International
  {
    value: 'International',
    labelId: 'Luar Negeri / Internasional',
    labelEn: 'International / Abroad',
    regionId: 'Internasional',
    regionEn: 'International',
  },
];

const BY_VALUE = new Map(INDONESIA_PROVINCES.map((p) => [p.value.toLowerCase(), p]));

export function formatProvinceLabel(value: string | null | undefined, lang: UiLanguage): string {
  if (!value) return '—';
  const entry = BY_VALUE.get(value.trim().toLowerCase());
  if (!entry) return value;
  return lang === 'id' ? entry.labelId : entry.labelEn;
}
