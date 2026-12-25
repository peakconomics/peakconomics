import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import {
  JournalLibraryClient,
  JournalLibrarySkeleton,
} from '@/components/journal/JournalLibraryClient';

export const metadata: Metadata = {
  title: 'Journal | Peakconomics',
  description:
    'Bilingual economics concept guides, olympiad readings, curated PDF notes, and Peak Trillion.',
};

export default function JournalPage() {
  return (
    <Suspense fallback={<JournalLibrarySkeleton />}>
      <JournalLibraryClient />
    </Suspense>
  );
}
