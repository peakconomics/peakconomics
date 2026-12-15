import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnv } from './env';

let client: SupabaseClient | null = null;

/** Browser Supabase client (cookie-based session, PKCE). Returns null when env vars are missing. */
export function getBrowserClient(): SupabaseClient | null {
  const { url, anonKey, isConfigured } = getSupabaseEnv();
  if (!isConfigured) return null;
  if (!client) client = createBrowserClient(url, anonKey);
  return client;
}
