import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  buildJournalMetaTitle,
  formatMetaDomain,
  stripMarkdownAndLatex,
} from '@/lib/metadata-utils';
import {
  getCachedPublishedReadableBySlug,
  getCachedRelatedPublicProblems,
  getReadableForReaderPage,
} from '@/lib/readables-server';
import { JournalReaderClient } from '@/components/journal/JournalReaderClient';

const DEFAULT_DRAFT_META: Metadata = {
  title: 'Journal Article | Peakconomics',
  description: 'Economics concept guides, olympiad readings, and curated PDFs on Peakconomics.',
  robots: { index: false, follow: false },
  openGraph: {
    type: 'article',
    title: 'Journal Article | Peakconomics',
    description: 'Economics concept guides, olympiad readings, and curated PDFs on Peakconomics.',
    images: [{ url: '/og-default.png', width: 1200, height: 630, alt: 'Peakconomics' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Journal Article | Peakconomics',
    description: 'Economics concept guides, olympiad readings, and curated PDFs on Peakconomics.',
    images: ['/og-default.png'],
  },
};

export async function generateMetadata(context: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await context.params;
  const published = await getCachedPublishedReadableBySlug(slug);

  // Never leak unpublished draft titles/excerpts into Open Graph metadata
  if (!published || !published.is_published) {
    return DEFAULT_DRAFT_META;
  }

  const badge =
    published.content_type === 'pdf'
      ? 'PDF'
      : published.content_type === 'guide'
        ? 'GUIDE'
        : 'ARTICLE';
  const domainName = formatMetaDomain(published.domain);
  const lengthUnit =
    published.content_type === 'pdf' && published.file_meta
      ? published.file_meta
      : `${published.reading_minutes} min`;

  const cleanTitle = stripMarkdownAndLatex(published.title_en || published.title_id, 80);
  const cleanExcerpt = stripMarkdownAndLatex(published.excerpt_en || published.excerpt_id, 130);

  const metaTitle = buildJournalMetaTitle(cleanTitle, 65);
  const metaLine = `${domainName} | ${lengthUnit}`;
  const description = `${badge} | ${metaLine}${cleanExcerpt ? ` - ${cleanExcerpt}` : ''}`;

  const ogImageUrl = `/api/og?type=journal&badge=${encodeURIComponent(
    badge
  )}&title=${encodeURIComponent(cleanTitle.slice(0, 80))}&meta=${encodeURIComponent(
    metaLine.slice(0, 100)
  )}`;

  return {
    title: metaTitle,
    description,
    openGraph: {
      type: 'article',
      title: metaTitle,
      description,
      images: [{ url: ogImageUrl, width: 1200, height: 630, alt: metaTitle }],
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function JournalReaderPage(context: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await context.params;
  const { readable } = await getReadableForReaderPage(slug);

  if (!readable) {
    notFound();
  }

  const relatedProblems = await getCachedRelatedPublicProblems(
    readable.related_problem_codes
  );

  return (
    <JournalReaderClient
      initialReadable={readable}
      initialRelatedProblems={relatedProblems}
    />
  );
}
