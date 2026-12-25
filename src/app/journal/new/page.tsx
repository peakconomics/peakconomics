import React from 'react';
import type { Metadata } from 'next';
import { JournalStudioForm } from '@/components/journal/JournalStudioForm';

export const metadata: Metadata = {
  title: 'Publish Readable | Peakconomics',
  robots: { index: false, follow: false },
};

export default function NewJournalReadablePage() {
  return <JournalStudioForm mode="create" />;
}
