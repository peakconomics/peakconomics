import type { MetadataRoute } from 'next';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { getSiteUrl } from '@/lib/site-config';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const SITE_URL = getSiteUrl();
  const now = new Date();
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: 'daily', priority: 1.0 },
    { url: `${SITE_URL}/problems`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/contests`, lastModified: now, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE_URL}/journal`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/trillion`, lastModified: now, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE_URL}/ranking`, lastModified: now, changeFrequency: 'daily', priority: 0.7 },
    { url: `${SITE_URL}/daily`, lastModified: now, changeFrequency: 'daily', priority: 0.7 },
    { url: `${SITE_URL}/privacy`, lastModified: now, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: now, changeFrequency: 'monthly', priority: 0.3 },
  ];

  const supabase = getPublicSupabaseClient();
  if (!supabase) return staticRoutes;

  try {
    const [problemsRes, readablesRes] = await Promise.all([
      supabase
        .from('problems_public')
        .select('code, visibility, updated_at')
        .eq('status', 'published')
        .order('updated_at', { ascending: false })
        .limit(1000),
      supabase
        .from('readables')
        .select('slug, updated_at')
        .eq('is_published', true)
        .order('published_at', { ascending: false })
        .limit(500),
    ]);

    const problemEntries: MetadataRoute.Sitemap = [];
    if (!problemsRes.error && Array.isArray(problemsRes.data)) {
      for (const row of problemsRes.data as Array<{
        code?: string | null;
        visibility?: string | null;
        updated_at?: string | null;
      }>) {
        const code = typeof row.code === 'string' ? row.code.trim() : '';
        if (!code) continue;
        const upper = code.toUpperCase();
        if ((row.visibility ?? 'public') === 'contest_only') continue;
        if (upper.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upper)) continue;

        problemEntries.push({
          url: `${SITE_URL}/problems/${encodeURIComponent(code)}`,
          lastModified: row.updated_at ? new Date(row.updated_at) : now,
          changeFrequency: 'weekly',
          priority: 0.7,
        });
      }
    }

    const journalEntries: MetadataRoute.Sitemap = [];
    if (!readablesRes.error && Array.isArray(readablesRes.data)) {
      for (const row of readablesRes.data as Array<{
        slug?: string | null;
        updated_at?: string | null;
      }>) {
        const slug = typeof row.slug === 'string' ? row.slug.trim() : '';
        if (!slug) continue;

        journalEntries.push({
          url: `${SITE_URL}/journal/${encodeURIComponent(slug)}`,
          lastModified: row.updated_at ? new Date(row.updated_at) : now,
          changeFrequency: 'weekly',
          priority: 0.8,
        });
      }
    }

    return [...staticRoutes, ...journalEntries, ...problemEntries];
  } catch {
    return staticRoutes;
  }
}
