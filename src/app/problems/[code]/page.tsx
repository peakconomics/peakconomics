import type { Metadata } from 'next';
import {
  buildProblemMetaTitle,
  formatMetaDomain,
  formatMetaProblemFormat,
  isPrivateOrUnreleasedProblem,
  stripMarkdownAndLatex,
} from '@/lib/metadata-utils';
import { getCachedPublicProblemMeta } from '@/lib/og-metadata-queries';
import { resolveLocalizedTitle } from '@/lib/localize';
import ProblemWorkspacePage from './ProblemWorkspaceClient';

interface PageProps {
  params: Promise<{ code: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { code } = await params;
  const decodedCode = decodeURIComponent(code);
  const row = await getCachedPublicProblemMeta(decodedCode);

  if (!row || isPrivateOrUnreleasedProblem(row)) {
    const privateTitle = 'Private Contest Problem | Peakconomics';
    const privateDesc = 'Timed economics competition problem on Peakconomics.';
    return {
      title: privateTitle,
      description: privateDesc,
      robots: { index: false, follow: false },
      openGraph: {
        type: 'article',
        title: privateTitle,
        description: privateDesc,
        images: [
          {
            url: '/og-default.png',
            width: 1200,
            height: 630,
            alt: privateTitle,
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        title: privateTitle,
        description: privateDesc,
        images: ['/og-default.png'],
      },
    };
  }

  const resolvedMetaTitle = resolveLocalizedTitle(
    { title_id: row.title_id, title_en: row.title_en, code: row.code },
    'en'
  );
  const displayTitle = resolvedMetaTitle.text;
  const title = buildProblemMetaTitle(row.code, displayTitle, 65);
  const excerpt = stripMarkdownAndLatex(row.statement_en || row.statement_id, 110);
  const domainText = formatMetaDomain(row.domain);
  const formatText = formatMetaProblemFormat(row.format, row.question_format);
  const metaLine = `${domainText} | ${formatText} | Rating ${row.rating}`;
  const description = excerpt ? `${metaLine} - ${excerpt}` : metaLine;
  const ogImageUrl = `/api/og?type=problem&badge=${encodeURIComponent(row.code)}&title=${encodeURIComponent(
    displayTitle.slice(0, 80)
  )}&meta=${encodeURIComponent(metaLine.slice(0, 100))}`;

  return {
    title,
    description,
    openGraph: {
      type: 'article',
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
  return <ProblemWorkspacePage />;
}
