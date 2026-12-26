import type { Metadata } from 'next';
import { getSiteUrl } from '@/lib/site-config';
import { AboutPageContent } from '@/components/about/AboutPageContent';

export const dynamic = 'force-static';

const SITE_URL = getSiteUrl();
const ABOUT_TITLE = 'About | Peakconomics';
const ABOUT_DESCRIPTION =
  'Peakconomics is an open, bilingual economics platform with a problem archive, timed contests, articles and PDFs, and the daily Peak Trillion game. It is made for students, teachers, self-learners, and competitors preparing for OSN, IEO, and similar events.';
const ABOUT_URL = `${SITE_URL}/about`;
const OG_IMAGE_URL = `${SITE_URL}/og-default.png`;

export const metadata: Metadata = {
  title: ABOUT_TITLE,
  description: ABOUT_DESCRIPTION,
  alternates: {
    canonical: ABOUT_URL,
  },
  openGraph: {
    title: ABOUT_TITLE,
    description: ABOUT_DESCRIPTION,
    url: ABOUT_URL,
    type: 'website',
    siteName: 'Peakconomics',
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Peakconomics | An Open Platform for Economics Problem Solving',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: ABOUT_TITLE,
    description: ABOUT_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function AboutPage() {
  return <AboutPageContent />;
}
