import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

function redirectTo(request: NextRequest, path: string) {
  const { origin } = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host');
  const isLocal = process.env.NODE_ENV === 'development';
  if (!isLocal && forwardedHost) return NextResponse.redirect(`https://${forwardedHost}${path}`);
  return NextResponse.redirect(`${origin}${path}`);
}

/** OAuth PKCE redirect target: exchanges `code` for a session, then routes to onboarding or home. */
export async function GET(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) return redirectTo(request, '/login?error=config');

  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  if (searchParams.get('error') || !code) return redirectTo(request, '/login?error=oauth');

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return redirectTo(request, '/login?error=oauth');

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return redirectTo(request, '/login?error=oauth');

  // Bootstrap admin: owner e-mail from ADMIN_EMAIL (requires the service-role key).
  const adminEmail = (process.env.ADMIN_EMAIL || process.env.NEXT_PUBLIC_ADMIN_EMAIL || '').trim().toLowerCase();
  if (adminEmail && user.email?.toLowerCase() === adminEmail) {
    const service = getServiceClient();
    if (service) await service.from('profiles').update({ role: 'admin' }).eq('id', user.id);
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('handle, onboarded')
    .eq('id', user.id)
    .maybeSingle();

  const next = safeNext(searchParams.get('next'));
  if (!profile || !profile.onboarded || !profile.handle) {
    return redirectTo(request, `/onboarding${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`);
  }
  return redirectTo(request, next);
}
