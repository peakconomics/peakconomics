import type { Metadata } from 'next';
import { getCachedPublicDailyMeta } from '@/lib/og-metadata-queries';
import DailyPage from '@/app/daily/DailyClient';

export async function generateMetadata(): Promise<Metadata> {
  const daily = await getCachedPublicDailyMeta();
  const editionDate = daily.edition_date;
  const title = `Peak Trillion (${editionDate}) | Peakconomics`;
  const description =
    'Daily economics trivia challenge on Peakconomics. Test your economic intuition in under 2 minutes.';
  const ogImageUrl = `/api/og?type=daily&badge=${encodeURIComponent(
    'PEAK TRILLION'
  )}&title=${encodeURIComponent(`Daily Edition (${editionDate})`)}&meta=${encodeURIComponent(
    '7-Round Economics Trivia Challenge'
  )}`;

  return {
    title,
    description,
    openGraph: {
      type: 'website',
      title,
      description,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default function TrillionPage() {
  return <DailyPage />;
}
