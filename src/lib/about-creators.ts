export interface AboutCreator {
  name: string;
  initials: string;
  role?: { en: string; id: string };
  profileSlug?: string;
}

export const ABOUT_CREATORS: readonly AboutCreator[] = [
  { name: 'Reyzaa Fathan Zakaria', initials: 'RF' },
  { name: 'Muhammad Izzudin Ghazi Suryomartono', initials: 'MI' },
  { name: 'Prisca Nurmala Ayu', initials: 'PN' },
  { name: 'Jesslyn Michael', initials: 'JM' },
  { name: 'Adzra Azizah', initials: 'AA' },
];
