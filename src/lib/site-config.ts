/**
 * Centralized Peakconomics site configuration & social links.
 */

export type SocialPlatform = 'instagram' | 'discord' | 'email';

export interface SocialLinkItem {
  id: SocialPlatform;
  name: string;
  handle: string;
  href: string;
  descriptionId: string;
  descriptionEn: string;
}

export const SITE_CONFIG = {
  name: 'Peakconomics',
  taglineId: 'Platform Pemecahan Masalah Ekonomi',
  taglineEn: 'Economics Problem Solving Platform',
  socials: [
    {
      id: 'instagram',
      name: 'Instagram',
      handle: '@peakconomics',
      href: 'https://instagram.com/peakconomics',
      descriptionId: 'Jadwal kontes, soal harian, dan ringkasan konsep ekonomi.',
      descriptionEn: 'Contest schedules, daily drills, and economics study notes.',
    },
    {
      id: 'discord',
      name: 'Discord',
      handle: 'Peakconomics Community',
      href: 'https://discord.gg/7PJt95MucM',
      descriptionId: 'Diskusi pembahasan soal, tantangan harian Peak Trillion, dan komunitas setter.',
      descriptionEn: 'Problem discussions, Peak Trillion daily trivia, and setter community.',
    },
    {
      id: 'email',
      name: 'Email',
      handle: 'peakconomics@gmail.com',
      href: 'mailto:peakconomics@gmail.com',
      descriptionId: 'Kolaborasi sekolah, kemitraan kontes, dan dukungan teknis.',
      descriptionEn: 'School partnerships, contest collaborations, and support.',
    },
  ] as SocialLinkItem[],
} as const;
