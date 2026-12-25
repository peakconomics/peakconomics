import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getServiceClient } from '@/lib/supabase/service';
import { READABLE_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import {
  detectReadableAdminSilently,
  normalizeReadableDetailRow,
} from '@/lib/readables-server';
import { JournalStudioForm } from '@/components/journal/JournalStudioForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Edit Readable | Peakconomics',
  robots: { index: false, follow: false },
};

export default async function EditJournalReadablePage(context: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await context.params;
  const cleanSlug = slug.trim().toLowerCase();

  const isAdmin = await detectReadableAdminSilently();
  if (!isAdmin) {
    // Render client studio which cleanly displays the bilingual 403 card
    return <JournalStudioForm mode="edit" />;
  }

  const service = getServiceClient();
  if (!service) {
    notFound();
  }

  const { data, error } = await service
    .from('readables')
    .select(READABLE_DETAIL_COLUMNS)
    .eq('slug', cleanSlug)
    .maybeSingle();

  if (error || !data) {
    notFound();
  }

  const initialReadable = normalizeReadableDetailRow(data as Record<string, unknown>);
  return <JournalStudioForm mode="edit" initialReadable={initialReadable} />;
}
