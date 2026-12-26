import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

const PUBLIC_BYPASS_PATHS = new Set([
  '/privacy',
  '/terms',
  '/api/og',
  '/og-default.png',
  '/robots.txt',
  '/sitemap.xml',
]);

function isPublicJournalGetPath(pathname: string): boolean {
  return (
    pathname === '/about' ||
    pathname === '/journal' ||
    pathname.startsWith('/journal/') ||
    pathname === '/api/readables' ||
    pathname.startsWith('/api/readables/')
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_BYPASS_PATHS.has(pathname) || pathname.startsWith('/api/og/')) {
    return NextResponse.next();
  }

  // Allow unauthenticated GET traffic to Journal & Readables APIs without session overhead
  if (request.method === 'GET' && isPublicJournalGetPath(pathname)) {
    const hasAuthCookie = request.cookies
      .getAll()
      .some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));
    if (!hasAuthCookie) {
      return NextResponse.next();
    }
  }

  return updateSession(request);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|privacy$|terms$|api/og(?:/.*)?$|og-default\\.png$|robots\\.txt$|sitemap\\.xml$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
