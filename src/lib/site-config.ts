/**
 * Centralized Peakconomics site configuration & social links.
 * Replace the placeholder URLs below with your official handles before launching.
 */

export type SocialPlatform = 'instagram' | 'discord' | 'youtube' | 'tiktok' | 'email';

export interface SocialLinkItem {
  id: SocialPlatform;
  name: string;
  handle: string;
  /** Replace placeholder URL with your real profile/invite URL */
  href: string;
  descriptionId: string;
  descriptionEn: string;
}

export const SITE_CONFIG = {
  name: 'Peakconomics',
  taglineId: 'Platform Olimpiade Ekonomi OSN & IEO',
  taglineEn: 'OSN & IEO Competitive Economics Platform',
  // Replace these placeholder URLs with your real social media & contact links:
  socials: [
    {
      id: 'instagram',
      name: 'Instagram',
      handle: '@peakconomics.id',
      href: 'https://instagram.com/PLACEHOLDER_PEAKCONOMICS',
      descriptionId: 'Jadwal kontes, soal harian, dan ringkasan materi OSN.',
      descriptionEn: 'Contest schedules, daily drills, and OSN study notes.',
    },
    {
      id: 'discord',
      name: 'Discord',
      handle: 'Peakconomics Community',
      href: 'https://discord.gg/PLACEHOLDER_PEAKCONOMICS',
      descriptionId: 'Diskusi pembahasan soal, sparring Arena, dan komunitas setter.',
      descriptionEn: 'Problem discussions, Arena sparring, and setter community.',
    },
    {
      id: 'youtube',
      name: 'YouTube',
      handle: 'Peakconomics Official',
      href: 'https://youtube.com/@PLACEHOLDER_PEAKCONOMICS',
      descriptionId: 'Video pembahasan resmi kontes dan bedah soal Pelatnas/IEO.',
      descriptionEn: 'Official contest editorials and Pelatnas/IEO walkthroughs.',
    },
    {
      id: 'tiktok',
      name: 'TikTok / X',
      handle: '@peakconomics',
      href: 'https://x.com/PLACEHOLDER_PEAKCONOMICS',
      descriptionId: 'Update singkat ekonomi makro, kebijakan moneter, dan tips cepat.',
      descriptionEn: 'Quick macro updates, monetary policy explainers, and sprint tips.',
    },
    {
      id: 'email',
      name: 'Email',
      handle: 'hello@peakconomics.id',
      href: 'mailto:PLACEHOLDER_EMAIL@peakconomics.id',
      descriptionId: 'Kolaborasi sekolah, kemitraan kontes, dan dukungan teknis.',
      descriptionEn: 'School partnerships, contest collaborations, and support.',
    },
  ] as SocialLinkItem[],
} as const;
