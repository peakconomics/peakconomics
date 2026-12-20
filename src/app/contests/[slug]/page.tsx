import type { Metadata } from 'next';
import { stripMarkdownAndLatex } from '@/lib/metadata-utils';
import { getCachedPublicContestMeta } from '@/lib/og-metadata-queries';
import ContestDetailPage from './ContestDetailClient';

interface PageProps {
  params: Promise<{ slug: string }>;
}

function formatUtcStart(iso: string | null): string {
  if (!iso) return 'Scheduled';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Scheduled';
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const min = String(dt.getUTCMinutes()).padStart(2, '0');
  return `Starts ${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const decodedSlug = decodeURIComponent(slug);
  const row = await getCachedPublicContestMeta(decodedSlug);

  if (!row) {
    const fallbackTitle = 'Contest | Peakconomics Contests';
    const fallbackDesc = 'Timed economics competition on Peakconomics.';
    return {
      title: fallbackTitle,
      description: fallbackDesc,
      openGraph: {
        type: 'website',
        title: fallbackTitle,
        description: fallbackDesc,
        images: [
          {
            url: '/og-default.png',
            width: 1200,
            height: 630,
            alt: fallbackTitle,
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        title: fallbackTitle,
        description: fallbackDesc,
        images: ['/og-default.png'],
      },
    };
  }

  const contestTitle = row.title_en.trim() || row.title_id.trim() || row.slug;
  const shortDesc = stripMarkdownAndLatex(row.description_en || row.description_id, 110);
  const ratedLabel = row.rated ? 'Rated' : 'Unrated';
  const scheduleLabel =
    row.schedule_mode === 'open_window' ? 'Open Window' : formatUtcStart(row.starts_at);
  const title = `${contestTitle} | Peakconomics Contests`;
  const metaLine = `${row.duration_minutes} min | ${ratedLabel} | ${scheduleLabel}`;
  const description = shortDesc ? `${shortDesc} | ${metaLine}` : metaLine;
  const ogImageUrl = `/api/og?type=contest&badge=CONTEST&title=${encodeURIComponent(
    contestTitle.slice(0, 80)
  )}&meta=${encodeURIComponent(metaLine.slice(0, 100))}`;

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

export default function Page() {
  return <ContestDetailPage />;
}
