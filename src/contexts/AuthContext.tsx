'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { getBrowserClient } from '@/lib/supabase/client';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { PROFILE_BASE_COLUMNS, PROFILE_COLUMNS } from '@/lib/supabase/columns';
import { invalidateCachePrefix } from '@/lib/client-cache';
import type { Profile, UiLanguage } from '@/lib/types';

const LANG_KEY = 'pkc_lang_v2';
const THEME_KEY = 'pkc_theme_v2';

type Theme = 'light' | 'dark';

interface AuthContextValue {
  supabase: SupabaseClient | null;
  configured: boolean;
  status: 'loading' | 'anon' | 'authed';
  loading: boolean;
  user: User | null;
  profile: Profile | null;
  isAdmin: boolean;
  isReviewer: boolean;
  uiLang: UiLanguage;
  setUiLang: (l: UiLanguage) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  patchProfileLocal: (partial: Partial<Profile>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const configured = useMemo(() => getSupabaseEnv().isConfigured, []);
  const supabase = useMemo(() => getBrowserClient(), []);

  const [status, setStatus] = useState<'loading' | 'anon' | 'authed'>(configured ? 'loading' : 'anon');
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [uiLang, setUiLangState] = useState<UiLanguage>('id');
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    try {
      const l = window.localStorage.getItem(LANG_KEY);
      if (l === 'en' || l === 'id') setUiLangState(l);
      const th = window.localStorage.getItem(THEME_KEY);
      setTheme(th === 'light' ? 'light' : 'dark');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.lang = uiLang;
  }, [theme, uiLang]);

  const loadProfile = useCallback(
    async (u: User | null) => {
      if (!supabase || !u) {
        setProfile(null);
        return;
      }
      let { data, error } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('id', u.id)
        .maybeSingle();
      if (error && /track|accent_ink|pinned_items|social_links|show_activity_grid/i.test(error.message)) {
        const fallback = await supabase
          .from('profiles')
          .select(PROFILE_BASE_COLUMNS)
          .eq('id', u.id)
          .maybeSingle();
        data = fallback.data as typeof data;
      }
      setProfile((data as Profile | null) ?? null);
    },
    [supabase]
  );

  const isStaticLegalPath = pathname === '/privacy' || pathname === '/terms' || pathname === '/about';

  useEffect(() => {
    if (!supabase) return;

    // On static legal routes, skip all Supabase network calls when the visitor has no Supabase auth cookie.
    if (
      isStaticLegalPath &&
      typeof document !== 'undefined' &&
      !document.cookie.includes('sb-')
    ) {
      setStatus('anon');
      return;
    }

    let active = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      const u = data.session?.user ?? null;
      setUser(u);
      await loadProfile(u);
      if (active) setStatus(u ? 'authed' : 'anon');
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      setUser(u);
      setStatus(u ? 'authed' : 'anon');
      // Defer to avoid deadlocks inside the auth callback.
      setTimeout(() => {
        void loadProfile(u);
      }, 0);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, loadProfile, isStaticLegalPath]);

  // First-time Google users must pick a handle before using the platform.
  useEffect(() => {
    if (status !== 'authed' || !user) return;
    if (profile === null) return; // still loading profile
    const exempt =
      pathname.startsWith('/onboarding') ||
      pathname.startsWith('/auth') ||
      pathname.startsWith('/login') ||
      pathname === '/privacy' ||
      pathname === '/terms';
    if (!profile.onboarded && !exempt) router.replace('/onboarding');
  }, [status, user, profile, pathname, router]);

  const setUiLang = useCallback((l: UiLanguage) => {
    setUiLangState(l);
    try {
      window.localStorage.setItem(LANG_KEY, l);
    } catch {
      // ignore
    }
  }, []);

  const setThemePref = useCallback((next: Theme) => {
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem(THEME_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    invalidateCachePrefix('user:');
    setUser(null);
    setProfile(null);
    setStatus('anon');
    router.push('/');
    router.refresh();
  }, [supabase, router]);

  const refreshProfile = useCallback(async () => {
    await loadProfile(user);
  }, [loadProfile, user]);

  const patchProfileLocal = useCallback((partial: Partial<Profile>) => {
    setProfile((prev) => (prev ? { ...prev, ...partial } : prev));
  }, []);

  const value: AuthContextValue = {
    supabase,
    configured,
    status,
    loading: status === 'loading',
    user,
    profile,
    isAdmin: profile?.role === 'admin',
    isReviewer: profile?.role === 'admin' || profile?.role === 'reviewer',
    uiLang,
    setUiLang,
    theme,
    setTheme: setThemePref,
    toggleTheme,
    signOut,
    refreshProfile,
    patchProfileLocal,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
