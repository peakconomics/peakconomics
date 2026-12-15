'use client';

import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/i18n/dictionary';

export function Container({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-6xl px-4 py-6 ${className}`}>{children}</div>;
}

export function Panel({
  title,
  right,
  children,
  className = '',
}: {
  title?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      {title !== undefined && (
        <div className="card-head">
          <h2 className="card-title">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function Loading() {
  const { uiLang } = useAuth();
  return <div className="px-4 py-6 text-center text-sm text-muted">{t(uiLang, 'loading')}</div>;
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="m-4 rounded-md border border-wa/40 bg-wa/10 px-3 py-2 text-sm text-wa">{message}</div>
  );
}

export function GoogleIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.5 24c0-1.59.28-3.14.76-4.59l-7.98-6.19A23.99 23.99 0 0 0 0 24c0 3.77.9 7.35 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Starts the Supabase Google OAuth (PKCE) flow. */
export function GoogleButton({ next }: { next?: string }) {
  const { supabase, uiLang } = useAuth();

  const start = async () => {
    if (!supabase) return;
    const redirectTo = `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, queryParams: { prompt: 'select_account' } },
    });
    if (error) window.location.href = '/login?error=oauth';
  };

  return (
    <button
      type="button"
      onClick={start}
      className="inline-flex items-center justify-center gap-2.5 whitespace-nowrap rounded-md border border-[#dadce0] bg-white px-5 py-2.5 text-sm font-semibold text-[#3c4043] shadow-sm transition-colors hover:bg-[#f7f8f8]"
    >
      <GoogleIcon />
      <span>{t(uiLang, 'continue_google')}</span>
    </button>
  );
}

export function LoginPrompt() {
  const { uiLang, status } = useAuth();
  if (status === 'loading') return <Loading />;
  return (
    <div className="empty">
      <p>{t(uiLang, 'login_required')}</p>
      <div className="mt-3 flex justify-center">
        <Link href="/login" className="btn">
          {t(uiLang, 'login')}
        </Link>
      </div>
    </div>
  );
}

export function ConfigNotice() {
  const { uiLang } = useAuth();
  return (
    <Container>
      <div className="card mx-auto max-w-xl p-6">
        <h1 className="font-serif text-lg font-bold">{t(uiLang, 'config_title')}</h1>
        <p className="mt-2 text-sm text-muted">{t(uiLang, 'config_body')}</p>
        <pre className="mono mt-4 overflow-x-auto rounded-md border border-line bg-panel-alt p-3 text-xs">
{`# .env.local
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
SUPABASE_SERVICE_ROLE_KEY=<service role key>
ADMIN_EMAIL=<owner gmail>`}
        </pre>
      </div>
    </Container>
  );
}
