import type { MetadataRoute } from 'next';
import { getPublicSupabaseClient } from '@/lib/supabase/public';

export const revalidate = 3600;

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://peakconomics.vercel.app').replace(
  /\/+$/,
  ''
);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: 'daily', priority: 1.0 },
    { url: `${SITE_URL}/problems`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/contests`, lastModified: now, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE_URL}/ranking`, lastModified: now, changeFrequency: 'daily', priority: 0.7 },
    { url: `${SITE_URL}/daily`, lastModified: now, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE_URL}/privacy`, lastModified: now, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: now, changeFrequency: 'monthly', priority: 0.3 },
  ];

  const supabase = getPublicSupabaseClient();
  if (!supabase) return staticRoutes;

  try {
    const { data, error } = await supabase
      .from('problems_public')
      .select('code, visibility, updated_at')
      .eq('status', 'published')
      .order('updated_at', { ascending: false })
      .limit(1000);

    if (error || !Array.isArray(data)) return staticRoutes;

    const problemEntries: MetadataRoute.Sitemap = [];
    for (const row of data as Array<{
      code?: string | null;
      visibility?: string | null;
      updated_at?: string | null;
    }>) {
      const code = typeof row.code === 'string' ? row.code.trim() : '';
      if (!code) continue;
      if ((row.visibility ?? 'public') === 'contest_only') continue;
      if (code.toUpperCase().startsWith('CNT-')) continue;

      problemEntries.push({
        url: `${SITE_URL}/problems/${encodeURIComponent(code)}`,
        lastModified: row.updated_at ? new Date(row.updated_at) : now,
        changeFrequency: 'weekly',
        priority: 0.7,
      });
    }

    return [...staticRoutes, ...problemEntries];
  } catch {
    return staticRoutes;
  }
}
