import type { SupabaseClient } from '@supabase/supabase-js';
import { PUBLIC_PROFILE_COLUMNS } from '@/lib/supabase/columns';
import type { PublicProfile } from '@/lib/types';

export function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export type ProfileMap = Record<string, PublicProfile>;

/** Loads public profiles (handle, rating, …) for a set of user ids. */
export async function fetchProfiles(sb: SupabaseClient, ids: (string | null | undefined)[]): Promise<ProfileMap> {
  const uniq = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (uniq.length === 0) return {};
  const { data, error } = await sb
    .from('public_profiles')
    .select(PUBLIC_PROFILE_COLUMNS)
    .in('id', uniq);
  if (error) throw new Error(error.message);
  const map: ProfileMap = {};
  for (const p of (data ?? []) as PublicProfile[]) map[p.id] = p;
  return map;
}

export function formatDateTime(iso: string, lang: 'id' | 'en'): string {
  return new Date(iso).toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function formatDate(iso: string, lang: 'id' | 'en'): string {
  return new Date(iso).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { dateStyle: 'medium' });
}
