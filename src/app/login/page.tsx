'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t } from '@/lib/i18n/dictionary';
import { Container, ErrorNote, GoogleButton } from '@/components/ui/Primitives';

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { status, profile, uiLang } = useAuth();

  const errorCode = params.get('error');
  const next = params.get('next') ?? undefined;

  useEffect(() => {
    if (status === 'authed' && profile) {
      router.replace(profile.onboarded && profile.handle ? next || '/' : '/onboarding');
    }
  }, [status, profile, router, next]);

  return (
    <Container className="py-12">
      <div className="card mx-auto max-w-md p-6 text-center">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'welcome_title')}</h1>
        <p className="mt-2 text-sm text-muted">
          {pick(
            uiLang,
            'Masuk menggunakan akun Google (Gmail) Anda untuk mengerjakan soal, mengikuti kontes, dan menyimpan streak Peak Trillion.',
            'Sign in with your Google (Gmail) account to solve problems, join contests, and track your Peak Trillion streak.'
          )}
        </p>

        {errorCode === 'oauth' && (
          <div className="mt-4 text-left">
            <ErrorNote
              message={pick(
                uiLang,
                'Autentikasi Google dibatalkan atau gagal. Silakan coba lagi.',
                'Google authentication was cancelled or failed. Please try again.'
              )}
            />
          </div>
        )}

        <div className="mt-6 flex justify-center">
          <GoogleButton next={next} />
        </div>
      </div>
    </Container>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<Container className="py-12 text-center text-sm text-muted">Loading…</Container>}>
      <LoginInner />
    </Suspense>
  );
}
