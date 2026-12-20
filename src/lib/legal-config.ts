/**
 * Centralized legal & compliance metadata for Peakconomics Privacy Policy,
 * Terms of Service, site footer, and Google OAuth consent verification.
 */

export const LEGAL_CONFIG = {
  platformName: 'Peakconomics',
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://peakconomics.vercel.app',
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'peakconomics@gmail.com',
  lastUpdatedIso: '2026-12-20',
  lastUpdatedEn: 'December 20, 2026',
  lastUpdatedId: '20 Desember 2026',
  deletionResponseDays: 14,
} as const;
