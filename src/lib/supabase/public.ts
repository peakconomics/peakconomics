import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnv } from './env';

/**
 * Cookie-free public anon Supabase client strictly for Edge-cached read-only GET routes.
 * Never reads `cookies()` or `headers()`, allowing Vercel Edge CDN to cache responses across users.
 */
export function getPublicSupabaseClient(): SupabaseClient | null {
  const { url, anonKey, isConfigured } = getSupabaseEnv();
  if (!isConfigured || !url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
