import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnv } from './env';

/**
 * Service-role client (server only). Used for deterministic grading (reads secret answer keys)
 * and trusted writes (submissions, contest standings, rating updates). Never import in client code.
 */
export function getServiceClient(): SupabaseClient | null {
  const { url } = getSupabaseEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
